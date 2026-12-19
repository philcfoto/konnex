import { CfnOutput, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { konnex, Stage } from '../config';

export interface AppStackProps extends StackProps {
  readonly stage: Stage;
  /** Git commit being deployed; recorded so a deploy can be verified. */
  readonly version: string;
}

/**
 * The per-stage application stack. In phase 0 it holds only a marker
 * parameter and a log group, which is enough to prove the gate: the stack
 * deploys and destroys cleanly from CI. Later phases add the VPC, database,
 * API and integrations here (or in nested stages of it).
 */
export class AppStack extends Stack {
  constructor(scope: Construct, id: string, props: AppStackProps) {
    super(scope, id, props);

    new ssm.StringParameter(this, 'DeployedVersion', {
      parameterName: `/${konnex.project}/${props.stage}/deployed-version`,
      stringValue: props.version,
      description: 'Git commit of the last successful deploy of this stage',
    });

    new logs.LogGroup(this, 'PlatformLogs', {
      logGroupName: `/${konnex.project}/${props.stage}/platform`,
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    new CfnOutput(this, 'Stage', { value: props.stage });
    new CfnOutput(this, 'DeployedVersionOutput', { value: props.version });
  }
}
