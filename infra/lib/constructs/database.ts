import { CustomResource, Duration, RemovalPolicy, Validations } from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as cr from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';
import { createHash } from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import * as path from 'path';
import { konnex, Stage } from '../config';
import { KonnexFunction, repoRoot } from './functions';
import { Network } from './network';

export interface DatabaseProps {
  readonly stage: Stage;
  readonly network: Network;
}

/** Hash of every migration file, so the migration runs when one changes. */
export function migrationsHash(): string {
  const dir = path.join(repoRoot, 'db/migrations');
  const h = createHash('sha256');
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    h.update(f).update(readFileSync(path.join(dir, f)));
  }
  return h.digest('hex').slice(0, 16);
}

/**
 * PostgreSQL 16 on RDS, the system of record (ADR 0006): db.t4g.micro,
 * single-AZ, 20 GB gp3, encrypted, TLS only, in the isolated subnets.
 * IAM database authentication lets the API log in without a password.
 * Migrations run on every deploy that changes them; the demo data is loaded
 * once with scripts/aws-seed.sh.
 */
export class Database extends Construct {
  readonly instance: rds.DatabaseInstance;
  readonly seedBucket: s3.Bucket;
  readonly migrateTrigger: KonnexFunction;

  constructor(scope: Construct, id: string, props: DatabaseProps) {
    super(scope, id);
    const { network, stage } = props;
    const ephemeral = stage === 'dev';

    const parameterGroup = new rds.ParameterGroup(this, 'Params', {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16 }),
      description: 'Konnex PostgreSQL 16: TLS required',
      parameters: { 'rds.force_ssl': '1' },
    });

    this.instance = new rds.DatabaseInstance(this, 'Postgres', {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16 }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.BURSTABLE4_GRAVITON, ec2.InstanceSize.MICRO),
      vpc: network.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [network.database],
      credentials: rds.Credentials.fromGeneratedSecret(konnex.masterDbUser),
      databaseName: 'konnex',
      allocatedStorage: 20,
      maxAllocatedStorage: 20,
      storageType: rds.StorageType.GP3,
      storageEncrypted: true,
      iamAuthentication: true,
      parameterGroup,
      multiAz: false,
      publiclyAccessible: false,
      backupRetention: Duration.days(1),
      deletionProtection: !ephemeral,
      removalPolicy: ephemeral ? RemovalPolicy.DESTROY : RemovalPolicy.SNAPSHOT,
      autoMinorVersionUpgrade: true,
    });
    for (const [rule, reason] of [
      ['AwsSolutions-RDS3', 'Single-AZ to stay inside the Free plan; Multi-AZ is the documented production path.'],
      ['AwsSolutions-RDS10', 'Deletion protection is on for the demo stage; the dev stage is torn down nightly by design.'],
      ['AwsSolutions-RDS11', 'Port 5432 is reachable only from the data functions security group in isolated subnets.'],
      ['AwsSolutions-SMG4', 'The admin secret is used only by the migration trigger; rotation would need a rotation Lambda with network access, deferred.'],
    ] as const) {
      Validations.of(this.instance).acknowledge({ id: rule, reason });
    }

    // Where scripts/aws-seed.sh puts seed.sql.gz for the migration function.
    this.seedBucket = new s3.Bucket(this, 'Seed', {
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      lifecycleRules: [{ expiration: Duration.days(7) }],
    });
    Validations.of(this.seedBucket).acknowledge({
      id: 'AwsSolutions-S1',
      reason: 'Holds a generated, synthetic seed file for a few days; access logs would add a second bucket for no audit value.',
    });

    const migrate = new KonnexFunction(this, 'Migrate', {
      handler: 'migrate',
      description: 'Konnex: applies db/migrations and loads seed data (in the VPC)',
      vpc: { vpc: network.vpc, securityGroup: network.dataFunctions },
      memorySize: 1024,
      timeout: Duration.minutes(10),
      environment: { SEED_BUCKET: this.seedBucket.bucketName, API_DB_USER: konnex.apiDbUser, ADMIN_DB_USER: konnex.adminDbUser },
      copy: [{ from: 'db/migrations', to: 'migrations' }],
    });
    this.seedBucket.grantRead(migrate);
    // Only used to recover when the owner's password is refused (migrate/connect.ts).
    this.instance.grantConnect(migrate, konnex.masterDbUser);

    Validations.of(migrate).acknowledge({
      id: 'AwsSolutions-IAM5',
      reason: 'CDK grantRead on the seed bucket (s3:GetObject* on bucket/*) and VPC ENI actions, which require Resource *.',
    });

    this.migrateTrigger = new KonnexFunction(this, 'MigrateTrigger', {
      handler: 'migrate-trigger',
      description: 'Konnex: reads the RDS admin secret and runs the migration function',
      timeout: Duration.minutes(11),
      memorySize: 256,
      environment: { DB_SECRET_ARN: this.instance.secret!.secretArn, MIGRATE_FUNCTION: migrate.functionName },
    });
    this.instance.secret!.grantRead(this.migrateTrigger);
    migrate.grantInvoke(this.migrateTrigger);
    Validations.of(this.migrateTrigger).acknowledge({
      id: 'AwsSolutions-IAM5',
      reason: 'CDK grantInvoke covers versions of the migration function (ARN:*) and X-Ray tracing needs Resource *.',
    });

    const provider = new cr.Provider(this, 'MigrationsProvider', {
      onEventHandler: this.migrateTrigger,
      logGroup: new logs.LogGroup(this, 'MigrationsProviderLogs', { retention: logs.RetentionDays.ONE_WEEK, removalPolicy: RemovalPolicy.DESTROY }),
    });
    Validations.of(provider).acknowledge({ id: 'AwsSolutions-L1', reason: 'Provider framework function runtime is managed by CDK.' });
    Validations.of(provider).acknowledge({ id: 'AwsSolutions-IAM4', reason: 'Provider framework uses the AWS managed basic execution role.' });
    Validations.of(provider).acknowledge({ id: 'AwsSolutions-IAM5', reason: 'Provider framework may invoke versions of the trigger function (function ARN with :*).' });
    const run = new CustomResource(this, 'Migrations', {
      serviceToken: provider.serviceToken,
      properties: { migrations: migrationsHash() },
    });
    run.node.addDependency(this.instance, migrate);
  }
}
