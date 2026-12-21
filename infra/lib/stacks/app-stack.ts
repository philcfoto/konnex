import { CfnOutput, Duration, RemovalPolicy, Stack, StackProps, Validations } from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as actions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subs from 'aws-cdk-lib/aws-sns-subscriptions';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { konnex, Stage } from '../config';
import { Api } from '../constructs/api';
import { Auth } from '../constructs/auth';
import { Database } from '../constructs/database';
import { DbAccess } from '../constructs/db-access';
import { EventTable } from '../constructs/events';
import { Network } from '../constructs/network';

export interface AppStackProps extends StackProps {
  readonly stage: Stage;
  /** Git commit being deployed; recorded so a deploy can be verified. */
  readonly version: string;
  /** Storefront origin, for Cognito callbacks and email links. */
  readonly storefrontUrl?: string;
  /** Verified SES identity for order emails; omitted = emails are logged. */
  readonly orderEmailFrom?: string;
  /** Where CloudWatch alarms are emailed; omitted = alarms without actions. */
  readonly alertEmail?: string;
  /** EventBridge partner bus for Salesforce Event Relay (phase 4); omitted = no rule yet. */
  readonly salesforceEventBus?: string;
}

/**
 * The per-stage application stack. Phase 0 proved it deploys and destroys
 * from CI; phase 3 adds the VPC (no NAT), PostgreSQL with IAM auth and
 * migrations, the DynamoDB event table, Cognito and the HTTP API with its
 * functions in two zones; phase 4 adds the CRM and marketing sync
 * (Salesforce, Klaviyo, Twilio) with its schedules and the Salesforce
 * Event Relay rule.
 */
export class AppStack extends Stack {
  readonly api: Api;

  constructor(scope: Construct, id: string, props: AppStackProps) {
    super(scope, id, props);
    const { stage } = props;
    const siteUrl = props.storefrontUrl ?? (stage === 'demo' ? `https://${konnex.domainName}` : 'http://localhost:3000');

    new ssm.StringParameter(this, 'DeployedVersion', {
      parameterName: `/${konnex.project}/${stage}/deployed-version`,
      stringValue: props.version,
      description: 'Git commit of the last successful deploy of this stage',
    });

    new logs.LogGroup(this, 'PlatformLogs', {
      logGroupName: `/${konnex.project}/${stage}/platform`,
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const network = new Network(this, 'Network');
    const database = new Database(this, 'Database', { stage, network });
    const dbAccess = new DbAccess(this, 'DbAccess', { stage, network, database });
    const eventTable = new EventTable(this, 'Events', { ephemeral: stage === 'dev' });
    const auth = new Auth(this, 'Auth', { stage, storefrontUrl: siteUrl });
    this.api = new Api(this, 'Api', {
      stage,
      version: props.version,
      network,
      database,
      events: eventTable,
      auth,
      siteUrl,
      orderEmailFrom: props.orderEmailFrom,
      revalidateUrl: props.storefrontUrl ? `${props.storefrontUrl}/api/revalidate` : undefined,
      salesforceEventBus: props.salesforceEventBus,
    });

    this.alarms(props.alertEmail);

    new CfnOutput(this, 'Stage', { value: stage });
    new CfnOutput(this, 'DeployedVersionOutput', { value: props.version });
    new CfnOutput(this, 'ApiUrl', { value: this.api.httpApi.apiEndpoint, description: 'KONNEX_API_URL for the storefront' });
    new CfnOutput(this, 'UserPoolId', { value: auth.userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', { value: auth.client.userPoolClientId, description: 'COGNITO_CLIENT_ID for the storefront' });
    new CfnOutput(this, 'CognitoDomain', { value: auth.domain.baseUrl(), description: 'COGNITO_DOMAIN for the storefront' });
    new CfnOutput(this, 'EventTableName', { value: eventTable.table.tableName });
    new CfnOutput(this, 'SeedBucket', { value: database.seedBucket.bucketName, description: 'scripts/aws-seed.sh uploads here' });
    new CfnOutput(this, 'DbHost', { value: database.instance.dbInstanceEndpointAddress, description: 'PostgreSQL host, reached through the bastion' });
    new CfnOutput(this, 'BastionInstanceId', { value: dbAccess.bastion.instanceId, description: 'scripts/db-connect.sh tunnels through this' });
    new CfnOutput(this, 'DbReaderPolicy', { value: dbAccess.userPolicy.managedPolicyName, description: 'Attach to a non-admin IAM user for read-only database access' });
    new CfnOutput(this, 'MigrateTriggerFunction', { value: database.migrateTrigger.functionName });
  }

  /** The blueprint's alarms: API 5xx, function errors, stream lag, dead letters. */
  private alarms(alertEmail?: string) {
    let topic: sns.Topic | undefined;
    if (alertEmail) {
      topic = new sns.Topic(this, 'Alerts', { displayName: 'Konnex alerts', enforceSSL: true });
      topic.addSubscription(new subs.EmailSubscription(alertEmail));
      Validations.of(topic).acknowledge({
        id: 'AwsSolutions-SNS2',
        reason: 'CloudWatch alarms cannot publish to a topic encrypted with the AWS managed SNS key, and a customer key costs monthly.',
      });
    }
    const act = (a: cloudwatch.Alarm) => topic && a.addAlarmAction(new actions.SnsAction(topic));
    const five = Duration.minutes(5);
    const { httpApi, functions, deadLetterQueues } = this.api;

    act(
      new cloudwatch.Alarm(this, 'Api5xx', {
        alarmDescription: 'Konnex API returned 5xx responses',
        metric: httpApi.metricServerError({ period: five, statistic: 'Sum' }),
        threshold: 5,
        evaluationPeriods: 1,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
    );
    for (const [name, fn] of Object.entries(functions)) {
      act(
        new cloudwatch.Alarm(this, `${name}Errors`, {
          alarmDescription: `Konnex ${name} function errors`,
          metric: fn.metricErrors({ period: five, statistic: 'Sum' }),
          threshold: 1,
          evaluationPeriods: 1,
          treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        }),
      );
    }
    for (const [name, fn] of [['Notify', functions.notify], ['DataWorker', functions.dataWorker]] as const) {
      act(
        new cloudwatch.Alarm(this, `${name}StreamLag`, {
          alarmDescription: `Konnex ${name} is falling behind the event table stream`,
          metric: fn.metric('IteratorAge', { period: five, statistic: 'Maximum' }),
          threshold: 60_000,
          evaluationPeriods: 1,
          treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        }),
      );
    }
    [...deadLetterQueues, ...(this.api.crmInboundDeadLetters ? [this.api.crmInboundDeadLetters] : [])].forEach((q, i) =>
      act(
        new cloudwatch.Alarm(this, `DeadLetters${i}`, {
          alarmDescription: 'Konnex events failed after retries and are waiting in a dead-letter queue',
          metric: q.metricApproximateNumberOfMessagesVisible({ period: five, statistic: 'Maximum' }),
          threshold: 1,
          evaluationPeriods: 1,
          treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        }),
      ),
    );
  }
}
