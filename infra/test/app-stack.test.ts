import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { readFileSync } from 'fs';
import * as path from 'path';
import { konnex } from '../lib/config';
import { AppStack } from '../lib/stacks/app-stack';

const env = { account: '123456789012', region: konnex.region };
const manifest = JSON.parse(readFileSync(path.join(__dirname, '../../services/api/src/routes/manifest.json'), 'utf8')) as Record<
  'dataApi' | 'edgeApi' | 'adminApi',
  { method: string; path: string; auth?: boolean; admin?: boolean }[]
>;

// Bundling all functions once per stack is the slow part; share the templates.
const dev = Template.fromStack(new AppStack(new App(), 'Dev', { env, stage: 'dev', version: 'abc123' }));
const demo = Template.fromStack(
  new AppStack(new App(), 'Demo', { env, stage: 'demo', version: 'abc123', storefrontUrl: 'https://konnex.co.uk', alertEmail: 'alerts@example.com' }),
);

type Res = { Type: string; Properties: Record<string, unknown> };
const resources = (t: Template, type: string) => Object.entries(t.findResources(type) as Record<string, Res>);
const fnByDescription = (t: Template, text: string) => {
  const hit = resources(t, 'AWS::Lambda::Function').find(([, r]) => String(r.Properties.Description ?? '').includes(text));
  if (!hit) throw new Error(`no function described ${text}`);
  return { id: hit[0], props: hit[1].Properties };
};
const policyFor = (t: Template, fnId: string) =>
  JSON.stringify(
    resources(t, 'AWS::IAM::Policy')
      .filter(([, p]) => JSON.stringify(p.Properties.Roles).includes(fnId.replace(/[0-9A-F]{8}$/, '')))
      .map(([, p]) => p.Properties.PolicyDocument),
  );

describe('network: no NAT gateway (ADR 0005)', () => {
  test('has no NAT or internet gateway, only DynamoDB and S3 gateway endpoints', () => {
    dev.resourceCountIs('AWS::EC2::NatGateway', 0);
    dev.resourceCountIs('AWS::EC2::InternetGateway', 0);
    dev.resourceCountIs('AWS::EC2::VPCEndpoint', 2);
    for (const [, e] of resources(dev, 'AWS::EC2::VPCEndpoint')) expect(e.Properties.VpcEndpointType).toBe('Gateway');
  });

  test('PostgreSQL accepts connections only from the data functions and the bastion; the bastion only SSH from the endpoint', () => {
    const ingress = resources(dev, 'AWS::EC2::SecurityGroupIngress').map(([, r]) => r.Properties);
    expect(ingress).toHaveLength(3);
    for (const rule of ingress) expect(rule.SourceSecurityGroupId).toBeDefined();
    expect(ingress.filter((r) => r.FromPort === 5432 && r.ToPort === 5432)).toHaveLength(2);
    expect(ingress.filter((r) => r.FromPort === 22 && r.ToPort === 22)).toHaveLength(1);
  });
});

describe('database access from a laptop (ADR 0011)', () => {
  test('a free Instance Connect Endpoint and a Free Tier micro Arm bastion, no public IP, IMDSv2, encrypted disk', () => {
    dev.resourceCountIs('AWS::EC2::InstanceConnectEndpoint', 1);
    dev.hasResourceProperties('AWS::EC2::InstanceConnectEndpoint', { PreserveClientIp: false });
    dev.resourceCountIs('AWS::EC2::Instance', 1);
    dev.hasResourceProperties('AWS::EC2::Instance', {
      InstanceType: 't4g.micro',
      InstanceInitiatedShutdownBehavior: 'stop',
      BlockDeviceMappings: [Match.objectLike({ Ebs: Match.objectLike({ Encrypted: true, VolumeType: 'gp3', VolumeSize: 8 }) })],
      Tags: Match.arrayWith([{ Key: 'konnex:bastion', Value: 'dev' }]),
    });
    dev.hasResourceProperties('AWS::EC2::LaunchTemplate', {
      LaunchTemplateData: Match.objectLike({ MetadataOptions: Match.objectLike({ HttpTokens: 'required' }) }),
    });
    for (const [, i] of resources(dev, 'AWS::EC2::Instance')) {
      expect(JSON.stringify(i.Properties)).not.toContain('AssociatePublicIpAddress":true');
    }
  });

  test('the bastion stops itself when idle', () => {
    const [[, bastion]] = resources(dev, 'AWS::EC2::Instance');
    const userData = JSON.stringify(bastion.Properties.UserData);
    expect(userData).toContain('konnex-idle-stop.timer');
    expect(userData).toContain('systemctl poweroff');
  });

  test('the reader policy tunnels to port 22 only and logs in as konnex_reader only', () => {
    const [[, policy]] = resources(demo, 'AWS::IAM::ManagedPolicy');
    expect(policy.Properties.ManagedPolicyName).toBe('konnex-demo-db-reader');
    const doc = JSON.stringify(policy.Properties.PolicyDocument);
    expect(doc).toContain('"ec2-instance-connect:remotePort":22');
    expect(doc).toContain('/konnex_reader');
    expect(doc).not.toContain('konnex_api');
    expect(doc).toContain('"aws:ResourceTag/konnex:bastion":"demo"');
  });
});

describe('API invoke permissions', () => {
  test('each function behind the HTTP API has one invoke permission, so destroy never edits a policy in parallel', () => {
    const perms = Object.values(dev.findResources('AWS::Lambda::Permission')).filter(
      (r) => (r as { Properties: { Principal?: string } }).Properties.Principal === 'apigateway.amazonaws.com',
    );
    const targets = perms.map((r) => JSON.stringify((r as { Properties: { FunctionName: unknown } }).Properties.FunctionName));
    expect(perms.length).toBeGreaterThan(0);
    expect(new Set(targets).size).toBe(targets.length);
  });
});

describe('database', () => {
  test('is a free-plan PostgreSQL 16 micro, private, encrypted, IAM auth on', () => {
    dev.hasResourceProperties('AWS::RDS::DBInstance', {
      Engine: 'postgres',
      EngineVersion: Match.stringLikeRegexp('^16'),
      DBInstanceClass: 'db.t4g.micro',
      AllocatedStorage: '20',
      StorageType: 'gp3',
      StorageEncrypted: true,
      PubliclyAccessible: false,
      MultiAZ: false,
      EnableIAMDatabaseAuthentication: true,
    });
    dev.hasResourceProperties('AWS::RDS::DBParameterGroup', { Parameters: { 'rds.force_ssl': '1' } });
  });

  test('dev is disposable; demo keeps a snapshot and deletion protection', () => {
    dev.hasResource('AWS::RDS::DBInstance', { DeletionPolicy: 'Delete' });
    demo.hasResource('AWS::RDS::DBInstance', { DeletionPolicy: 'Snapshot', Properties: Match.objectLike({ DeletionProtection: true }) });
  });

  test('migrations run on deploy through a custom resource keyed on the migration files', () => {
    dev.hasResourceProperties('AWS::CloudFormation::CustomResource', { migrations: Match.stringLikeRegexp('^[0-9a-f]{16}$') });
  });
});

describe('functions: two zones (ADR 0009)', () => {
  test('data functions run in the VPC and may log in to PostgreSQL as konnex_api only', () => {
    for (const name of ['Konnex data API', 'Konnex data worker']) {
      const fn = fnByDescription(dev, name);
      expect(fn.props.VpcConfig).toBeDefined();
      expect(fn.props.Runtime).toBe('nodejs22.x');
      expect(fn.props.Architectures).toEqual(['arm64']);
      const policy = policyFor(dev, fn.id);
      expect(policy).toContain('rds-db:connect');
      expect(policy).toContain('dbuser:');
      expect(policy).toContain('/konnex_api');
      expect(policy).not.toContain('ssm:GetParametersByPath');
    }
  });

  test('the admin API runs in the VPC and may log in to PostgreSQL as konnex_console only (ADR 0011)', () => {
    const fn = fnByDescription(dev, 'Konnex admin API');
    expect(fn.props.VpcConfig).toBeDefined();
    expect((fn.props.Environment as { Variables: Record<string, string> }).Variables.DB_USER).toBe('konnex_console');
    const policy = policyFor(dev, fn.id);
    expect(policy).toContain('/konnex_console');
    // The owner RDS creates must never be a function's login: rds_iam would lock its password out.
    expect(policy).not.toContain('/konnex_admin');
    expect(policy).not.toContain('/konnex_api');
    expect(policy).not.toContain('ssm:GetParametersByPath');
    expect(policy).not.toContain('lambda:InvokeFunction');
  });

  test('edge, notify, CRM inbound and reconcile run outside the VPC, never connect to the database, and read only their stage keys', () => {
    for (const name of ['Konnex edge API', 'Konnex notify', 'Konnex CRM inbound', 'Konnex reconcile']) {
      const fn = fnByDescription(dev, name);
      expect(fn.props.VpcConfig).toBeUndefined();
      const policy = policyFor(dev, fn.id);
      expect(policy).not.toContain('rds-db:connect');
      expect(policy).toContain('parameter/konnex/dev');
      expect(policy).toContain('parameter/konnex/dev/');
      expect(policy).not.toContain('parameter/konnex/demo');
    }
  });

  test('only the edge-zone functions that need PostgreSQL may invoke the data worker', () => {
    const worker = fnByDescription(dev, 'Konnex data worker');
    const invokers = resources(dev, 'AWS::IAM::Policy').filter(([, p]) =>
      (p.Properties.PolicyDocument as { Statement: { Action: unknown; Resource: unknown }[] }).Statement.some(
        (s) => JSON.stringify(s.Action).includes('lambda:InvokeFunction') && JSON.stringify(s.Resource).includes(worker.id),
      ),
    );
    const roles = invokers.map(([, p]) => JSON.stringify(p.Properties.Roles)).sort();
    expect(roles).toEqual([expect.stringContaining('EdgeApi'), expect.stringContaining('Notify'), expect.stringContaining('Reconcile')]);
    // CrmInbound only writes to the event table; it never reaches the worker.
    expect(roles.some((r) => r.includes('CrmInbound'))).toBe(false);
  });
});

describe('phase 4: CRM and marketing sync', () => {
  test('schedules the welcome reminders hourly and the reconcile nightly', () => {
    const rules = resources(dev, 'AWS::Events::Rule').map(([, r]) => r.Properties);
    expect(rules.find((r) => String(r.Description).includes('welcome-code SMS'))?.ScheduleExpression).toBe('rate(1 hour)');
    expect(rules.find((r) => String(r.Description).includes('reconcile'))?.ScheduleExpression).toBe('cron(30 2 * * ? *)');
  });

  test('adds the Salesforce Event Relay rule, with a dead-letter queue, only once the partner bus is named', () => {
    const app = new App();
    const withBus = Template.fromStack(new AppStack(app, 'WithBus', {
      env, stage: 'dev', version: 'test',
      salesforceEventBus: 'aws.partner/salesforce.com/00DFAKE/0YLFAKE',
    }));
    withBus.hasResourceProperties('AWS::Events::Rule', {
      EventBusName: 'aws.partner/salesforce.com/00DFAKE/0YLFAKE',
      EventPattern: { source: [{ prefix: 'aws.partner/salesforce.com' }] },
    });
    expect(resources(dev, 'AWS::Events::Rule').some(([, r]) => r.Properties.EventBusName)).toBe(false);
  });
});

describe('event table and streams', () => {
  test('stays inside the always-free DynamoDB allowance, streams new images, expires items', () => {
    dev.hasResourceProperties('AWS::DynamoDB::Table', {
      ProvisionedThroughput: { ReadCapacityUnits: 5, WriteCapacityUnits: 5 },
      StreamSpecification: { StreamViewType: 'NEW_IMAGE' },
      TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
    });
  });

  test('each consumer sees only its direction, retries partially and dead-letters', () => {
    const maps = resources(dev, 'AWS::Lambda::EventSourceMapping').map(([, m]) => m.Properties);
    expect(maps).toHaveLength(2);
    const patterns = maps.map((m) => JSON.stringify(m.FilterCriteria));
    expect(patterns.some((p) => p.includes('\\"out\\"'))).toBe(true);
    expect(patterns.some((p) => p.includes('\\"in\\"'))).toBe(true);
    for (const m of maps) {
      expect(m.FunctionResponseTypes).toEqual(['ReportBatchItemFailures']);
      expect(m.BisectBatchOnFunctionError).toBe(true);
      expect(m.DestinationConfig).toBeDefined();
    }
  });

  test('a schedule relays anything the outbox left behind', () => {
    dev.hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'rate(5 minutes)',
      Targets: [Match.objectLike({ Input: JSON.stringify({ kind: 'relay' }) })],
    });
  });
});

describe('HTTP API', () => {
  test('serves every route in the manifest, and only /account and /admin need a Cognito token', () => {
    const routes = resources(dev, 'AWS::ApiGatewayV2::Route').map(([, r]) => r.Properties);
    const want = [...manifest.dataApi, ...manifest.edgeApi, ...manifest.adminApi];
    expect(routes.map((r) => r.RouteKey).sort()).toEqual(want.map((r) => `${r.method} ${r.path}`).sort());
    for (const r of routes) {
      const spec = want.find((w) => `${w.method} ${w.path}` === r.RouteKey)!;
      expect(r.AuthorizationType).toBe(spec.auth || spec.admin ? 'JWT' : 'NONE');
    }
    dev.hasResourceProperties('AWS::ApiGatewayV2::Authorizer', { AuthorizerType: 'JWT' });
  });

  test('throttles the whole API and logs access', () => {
    dev.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      DefaultRouteSettings: { ThrottlingRateLimit: 20, ThrottlingBurstLimit: 40 },
      AccessLogSettings: Match.objectLike({ DestinationArn: Match.anyValue() }),
    });
  });
});

describe('Cognito', () => {
  test('uses the Lite plan, email sign-in and the code flow back to the storefront', () => {
    dev.hasResourceProperties('AWS::Cognito::UserPool', { UserPoolTier: 'LITE', UsernameAttributes: ['email'] });
    demo.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      AllowedOAuthFlows: ['code'],
      GenerateSecret: false,
      CallbackURLs: Match.arrayWith(['https://konnex.co.uk/auth/callback']),
    });
  });
});

describe('alarms', () => {
  test('email the alert address when one is given', () => {
    demo.hasResourceProperties('AWS::SNS::Subscription', { Protocol: 'email', Endpoint: 'alerts@example.com' });
    expect(resources(demo, 'AWS::CloudWatch::Alarm').length).toBeGreaterThanOrEqual(8);
    dev.resourceCountIs('AWS::SNS::Topic', 0);
  });
});
