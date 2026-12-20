import * as ec2 from 'aws-cdk-lib/aws-ec2';
import { Validations } from 'aws-cdk-lib';
import { Construct } from 'constructs';

/**
 * The VPC: two isolated subnets (RDS needs two AZs) and nothing that bills
 * by the hour. No NAT gateway and no internet gateway (ADR 0005): functions
 * in here reach only PostgreSQL, plus DynamoDB and S3 through free gateway
 * endpoints. Anything that must reach the internet runs outside the VPC.
 */
export class Network extends Construct {
  readonly vpc: ec2.Vpc;
  readonly dataFunctions: ec2.SecurityGroup;
  readonly database: ec2.SecurityGroup;

  constructor(scope: Construct, id: string) {
    super(scope, id);
    this.vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [{ name: 'data', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 }],
      gatewayEndpoints: {
        DynamoDb: { service: ec2.GatewayVpcEndpointAwsService.DYNAMODB },
        S3: { service: ec2.GatewayVpcEndpointAwsService.S3 },
      },
    });
    Validations.of(this.vpc).acknowledge({
      id: 'AwsSolutions-VPC7',
      reason: 'Flow logs bill per GB ingested; the VPC has no internet path at all, so they are left off in the demo and named as a production addition.',
    });

    this.dataFunctions = new ec2.SecurityGroup(this, 'DataFunctions', {
      vpc: this.vpc,
      description: 'Konnex data functions (Lambda in the VPC)',
      allowAllOutbound: false,
    });
    this.database = new ec2.SecurityGroup(this, 'Database', {
      vpc: this.vpc,
      description: 'Konnex PostgreSQL: reachable only from the data functions',
      allowAllOutbound: false,
    });
    this.database.addIngressRule(this.dataFunctions, ec2.Port.tcp(5432), 'PostgreSQL from the data functions');
    this.dataFunctions.addEgressRule(this.database, ec2.Port.tcp(5432), 'PostgreSQL');
    // HTTPS out reaches only the DynamoDB and S3 gateway endpoints: the VPC
    // has no internet or NAT gateway, so there is nowhere else to go.
    this.dataFunctions.addEgressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), 'DynamoDB and S3 gateway endpoints');
  }
}
