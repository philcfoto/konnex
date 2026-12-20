import { Duration, RemovalPolicy, Validations } from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import * as path from 'path';
import { konnex } from '../config';

export const repoRoot = path.resolve(__dirname, '../../..');
const handlers = path.join(repoRoot, 'services/api/src/handlers');

export interface KonnexFunctionProps {
  /** File name in services/api/src/handlers, without .ts. */
  readonly handler: string;
  readonly description: string;
  /** Set for data functions: they run in the isolated subnets. */
  readonly vpc?: { vpc: ec2.IVpc; securityGroup: ec2.ISecurityGroup };
  readonly environment?: Record<string, string>;
  readonly memorySize?: number;
  readonly timeout?: Duration;
  /** Extra files to copy next to the bundle (from the repo root). */
  readonly copy?: { from: string; to: string }[];
}

/**
 * One Konnex Lambda: Node.js 22 on Arm (cheaper per ms), bundled from
 * services/api with esbuild as ESM, JSON logs kept for 7 days, X-Ray on.
 */
export class KonnexFunction extends nodejs.NodejsFunction {
  constructor(scope: Construct, id: string, props: KonnexFunctionProps) {
    const logGroup = new logs.LogGroup(scope, `${id}Logs`, {
      retention: konnex.logRetentionDays === 7 ? logs.RetentionDays.ONE_WEEK : logs.RetentionDays.THREE_DAYS,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    super(scope, id, {
      entry: path.join(handlers, `${props.handler}.ts`),
      projectRoot: repoRoot,
      depsLockFilePath: path.join(repoRoot, 'package-lock.json'),
      description: props.description,
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: props.memorySize ?? 512,
      timeout: props.timeout ?? Duration.seconds(15),
      tracing: lambda.Tracing.ACTIVE,
      loggingFormat: lambda.LoggingFormat.JSON,
      logGroup,
      environment: {
        NODE_OPTIONS: '--enable-source-maps',
        // Node 20+ runtimes don't load the RDS CA bundle unless asked.
        NODE_EXTRA_CA_CERTS: '/var/runtime/ca-cert.pem',
        ...props.environment,
      },
      ...(props.vpc
        ? {
            vpc: props.vpc.vpc,
            vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
            securityGroups: [props.vpc.securityGroup],
          }
        : {}),
      bundling: {
        format: nodejs.OutputFormat.ESM,
        target: 'node22',
        mainFields: ['module', 'main'],
        sourceMap: true,
        minify: true,
        // Bundle the AWS SDK too, so versions are pinned by package-lock.
        bundleAwsSDK: true,
        externalModules: ['pg-native'],
        // CommonJS dependencies (pg) still call require() inside the ESM bundle.
        banner: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);",
        commandHooks: {
          beforeBundling: () => [],
          beforeInstall: () => [],
          afterBundling: (inputDir: string, outputDir: string) =>
            (props.copy ?? []).map((c) => `cp -r "${path.posix.join(inputDir, c.from)}" "${path.posix.join(outputDir, c.to)}"`),
        },
      },
    });
    Validations.of(this).acknowledge({
      id: 'AwsSolutions-L1',
      reason: 'Node.js 22 is pinned on purpose so local, CI and Lambda run the same major version (engines in package.json).',
    });
  }
}
