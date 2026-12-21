import { Stack, Validations } from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import { konnex, Stage } from '../config';
import { Database } from './database';
import { Network } from './network';

export interface DbAccessProps {
  readonly stage: Stage;
  readonly network: Network;
  readonly database: Database;
}

/** Minutes without an SSH session before the bastion stops itself. */
export const bastionIdleMinutes = 30;

/**
 * A way in to PostgreSQL from a laptop, for DataGrip, IntelliJ, VS Code or
 * psql, without opening the VPC to the internet (ADR 0011).
 *
 * EC2 Instance Connect Endpoint (free) -> SSH (port 22 only) -> a tiny Arm
 * bastion in the isolated subnet -> port 5432 on RDS. No NAT, no internet
 * gateway, no interface endpoints, no public IP and no long-lived SSH key:
 * each session pushes a one-minute key with SendSSHPublicKey. The bastion
 * stops itself when nobody has used it for half an hour, so it costs pennies.
 *
 * The database login is konnex_reader (migration 0013): read only, IAM
 * authentication, so its password is a 15-minute token.
 */
export class DbAccess extends Construct {
  readonly bastion: ec2.Instance;
  readonly endpoint: ec2.CfnInstanceConnectEndpoint;
  readonly userPolicy: iam.ManagedPolicy;

  constructor(scope: Construct, id: string, props: DbAccessProps) {
    super(scope, id);
    const { stage, network, database } = props;
    const { vpc } = network;
    const subnet = vpc.isolatedSubnets[0];

    const endpointSg = new ec2.SecurityGroup(this, 'EndpointSg', {
      vpc,
      description: 'Konnex EC2 Instance Connect Endpoint: SSH to the bastion only',
      allowAllOutbound: false,
    });
    const bastionSg = new ec2.SecurityGroup(this, 'BastionSg', {
      vpc,
      description: 'Konnex bastion: SSH from the Instance Connect Endpoint, PostgreSQL out',
      allowAllOutbound: false,
    });
    endpointSg.addEgressRule(bastionSg, ec2.Port.tcp(22), 'SSH to the bastion');
    bastionSg.addIngressRule(endpointSg, ec2.Port.tcp(22), 'SSH from the Instance Connect Endpoint');
    bastionSg.addEgressRule(network.database, ec2.Port.tcp(5432), 'PostgreSQL');
    network.database.addIngressRule(bastionSg, ec2.Port.tcp(5432), 'PostgreSQL from the bastion (DB access tunnel)');

    // The endpoint sees the bastion from its own address, so the bastion's
    // security group can name the endpoint's group as the only SSH source.
    this.endpoint = new ec2.CfnInstanceConnectEndpoint(this, 'Endpoint', {
      subnetId: subnet.subnetId,
      securityGroupIds: [endpointSg.securityGroupId],
      preserveClientIp: false,
    });

    const userData = ec2.UserData.forLinux();
    userData.addCommands(...idleStopScript());

    this.bastion = new ec2.Instance(this, 'Bastion', {
      vpc,
      vpcSubnets: { subnets: [subnet] },
      securityGroup: bastionSg,
      // t4g.micro, not nano: a Free plan account may only launch Free Tier
      // eligible types, and t4g.nano isn't one (CREATE_FAILED, 2026-12-21).
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.BURSTABLE4_GRAVITON, ec2.InstanceSize.MICRO),
      // Amazon Linux 2023 ships sshd and ec2-instance-connect, so nothing has
      // to be installed (there is no internet to install from). The image is
      // resolved at each deploy: a new AMI replaces the bastion, which keeps it
      // patched without a NAT gateway.
      machineImage: ec2.MachineImage.latestAmazonLinux2023({ cpuType: ec2.AmazonLinuxCpuType.ARM_64 }),
      requireImdsv2: true,
      associatePublicIpAddress: false,
      userData,
      blockDevices: [{ deviceName: '/dev/xvda', volume: ec2.BlockDeviceVolume.ebs(8, { encrypted: true, volumeType: ec2.EbsDeviceVolumeType.GP3 }) }],
      instanceName: `konnex-${stage}-bastion`,
    });
    // Stopping the OS stops (not terminates) the instance, so it can be started again.
    (this.bastion.node.defaultChild as ec2.CfnInstance).instanceInitiatedShutdownBehavior = 'stop';
    this.bastion.instance.tags.setTag('konnex:bastion', stage);
    this.bastion.node.addDependency(this.endpoint);

    for (const [rule, reason] of [
      ['AwsSolutions-EC28', 'Detailed monitoring bills per metric; a bastion that runs a few hours a week does not need one-minute metrics.'],
      ['AwsSolutions-EC29', 'The bastion is stateless and is replaced on every new AMI by design; termination protection would block that.'],
    ] as const) {
      Validations.of(this.bastion).acknowledge({ id: rule, reason });
    }

    // What a person needs to open the tunnel and log in as konnex_reader.
    // An administrator already has all of this; attach it to anyone else.
    const { account, region } = Stack.of(this);
    const instanceArn = `arn:aws:ec2:${region}:${account}:instance/*`;
    const bastionTag = { StringEquals: { 'aws:ResourceTag/konnex:bastion': stage } };
    this.userPolicy = new iam.ManagedPolicy(this, 'UserPolicy', {
      managedPolicyName: `konnex-${stage}-db-reader`,
      description: `Open the Konnex ${stage} database tunnel and log in as ${konnex.readerDbUser} (read only)`,
      statements: [
        new iam.PolicyStatement({
          sid: 'FindTheBastion',
          actions: ['ec2:DescribeInstances', 'ec2:DescribeInstanceConnectEndpoints', 'cloudformation:DescribeStacks'],
          resources: ['*'],
        }),
        new iam.PolicyStatement({
          sid: 'StartTheBastion',
          actions: ['ec2:StartInstances'],
          resources: [instanceArn],
          conditions: bastionTag,
        }),
        new iam.PolicyStatement({
          sid: 'PushOneMinuteKey',
          actions: ['ec2-instance-connect:SendSSHPublicKey'],
          resources: [instanceArn],
          conditions: { StringEquals: { 'aws:ResourceTag/konnex:bastion': stage, 'ec2:osuser': 'ec2-user' } },
        }),
        new iam.PolicyStatement({
          sid: 'OpenTunnelToSshOnly',
          actions: ['ec2-instance-connect:OpenTunnel'],
          resources: [`arn:aws:ec2:${region}:${account}:instance-connect-endpoint/${this.endpoint.attrId}`],
          conditions: { NumericEquals: { 'ec2-instance-connect:remotePort': 22 } },
        }),
        new iam.PolicyStatement({
          sid: 'LogInAsReader',
          actions: ['rds-db:connect'],
          resources: [`arn:aws:rds-db:${region}:${account}:dbuser:${database.instance.instanceResourceId}/${konnex.readerDbUser}`],
        }),
      ],
    });
    Validations.of(this.userPolicy).acknowledge({
      id: 'AwsSolutions-IAM5',
      reason: 'Describe calls do not support resource scoping; start and key push are limited to instances tagged as this stage bastion.',
    });
  }
}

/**
 * A systemd timer that powers the bastion off after bastionIdleMinutes with
 * no SSH connection. Power off = stop, because of the shutdown behaviour.
 */
function idleStopScript(): string[] {
  const script = [
    '#!/bin/bash',
    '# Stops this bastion when nobody has been connected for a while.',
    'stamp=/run/konnex-last-ssh',
    '[ -f "$stamp" ] || touch "$stamp"',
    "if ss -Htn state established '( sport = :22 )' | grep -q .; then touch \"$stamp\"; exit 0; fi",
    `if [ -n "$(find "$stamp" -mmin +${bastionIdleMinutes - 1})" ]; then systemctl poweroff; fi`,
  ].join('\n');
  return [
    `cat > /usr/local/bin/konnex-idle-stop <<'EOF'\n${script}\nEOF`,
    'chmod 755 /usr/local/bin/konnex-idle-stop',
    "printf '[Unit]\\nDescription=Stop the Konnex bastion when idle\\n[Service]\\nType=oneshot\\nExecStart=/usr/local/bin/konnex-idle-stop\\n' > /etc/systemd/system/konnex-idle-stop.service",
    "printf '[Unit]\\nDescription=Check every 5 minutes whether the Konnex bastion is idle\\n[Timer]\\nOnBootSec=5min\\nOnUnitActiveSec=5min\\n[Install]\\nWantedBy=timers.target\\n' > /etc/systemd/system/konnex-idle-stop.timer",
    'systemctl daemon-reload',
    'systemctl enable --now konnex-idle-stop.timer',
  ];
}
