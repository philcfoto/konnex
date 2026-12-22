import { Aws, Duration, RemovalPolicy, Stack, Validations } from 'aws-cdk-lib';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import { readFileSync } from 'fs';
import * as path from 'path';
import { konnex, Stage } from '../config';
import { Auth } from './auth';
import { Database } from './database';
import { EventTable } from './events';
import { KonnexFunction, repoRoot } from './functions';
import { Network } from './network';

type RouteSpec = { method: 'GET' | 'POST'; path: string; auth?: boolean; admin?: boolean };
/** The same route list the functions serve (checked by a test in services/api). */
const manifest: { dataApi: RouteSpec[]; edgeApi: RouteSpec[]; adminApi: RouteSpec[] } = JSON.parse(
  readFileSync(path.join(repoRoot, 'services/api/src/routes/manifest.json'), 'utf8'),
);

export interface ApiProps {
  readonly stage: Stage;
  readonly version: string;
  readonly network: Network;
  readonly database: Database;
  readonly events: EventTable;
  readonly auth: Auth;
  readonly siteUrl: string;
  /** SES identity to send order emails from; without it emails are logged (stub). */
  readonly orderEmailFrom?: string;
  /** Storefront's on-demand revalidation hook, called after order.paid. */
  readonly revalidateUrl?: string;
  /**
   * Name of the EventBridge partner event bus that Salesforce Event Relay
   * publishes Change Data Capture events to (aws.partner/salesforce.com/...).
   * Omitted until the relay exists; the CrmInbound function is deployed
   * either way.
   */
  readonly salesforceEventBus?: string;
}

/**
 * The HTTP API and its functions, in two zones (ADR 0009):
 *
 *   inside the VPC (PostgreSQL only)   outside the VPC (internet, no DB)
 *   - data-api: catalogue, basket ...  - edge-api: checkout, sign-up, webhooks
 *   - data-worker: commands, inbound   - notify: outbound events (SES, and
 *     events, outbox relay and           the Salesforce / Klaviyo / Twilio sync)
 *     welcome reminder schedules       - crm-inbound: Salesforce CDC from
 *                                        EventBridge to the event table
 *                                      - reconcile: nightly drift check
 *
 * The edge functions call the worker by Lambda invoke; the worker never
 * calls out.
 *
 * The admin console (ADR 0011) has its own function, admin-api, in the VPC,
 * logged in to PostgreSQL as a separate user (konnex_console) with only the
 * write rights the console's actions need. All of its routes sit behind the
 * Cognito JWT authoriser and check the "admin" group in the function.
 */
export class Api extends Construct {
  readonly httpApi: apigw.HttpApi;
  readonly functions: Record<'dataApi' | 'dataWorker' | 'edgeApi' | 'notify' | 'crmInbound' | 'reconcile' | 'adminApi', KonnexFunction>;
  readonly deadLetterQueues: sqs.Queue[];
  /** Salesforce events that failed after EventBridge's retries (only once the relay is wired). */
  crmInboundDeadLetters?: sqs.Queue;

  constructor(scope: Construct, id: string, props: ApiProps) {
    super(scope, id);
    const { network, database, events: eventTable, auth, stage } = props;
    const secretsPath = `/${konnex.project}/${stage}/`;

    const dbEnv = {
      DB_HOST: database.instance.dbInstanceEndpointAddress,
      DB_PORT: database.instance.dbInstanceEndpointPort,
      DB_NAME: 'konnex',
      DB_USER: konnex.apiDbUser,
      EVENT_TABLE: eventTable.table.tableName,
      VERSION: props.version,
    };
    const inVpc = { vpc: network.vpc, securityGroup: network.dataFunctions };

    const dataApi = new KonnexFunction(this, 'DataApi', {
      handler: 'data-api',
      description: 'Konnex data API: catalogue, search, basket, orders, account (in the VPC)',
      vpc: inVpc,
      environment: dbEnv,
    });
    const dataWorker = new KonnexFunction(this, 'DataWorker', {
      handler: 'data-worker',
      description: 'Konnex data worker: edge commands, inbound events, outbox relay (in the VPC)',
      vpc: inVpc,
      environment: dbEnv,
      timeout: Duration.seconds(30),
    });
    const edgeApi = new KonnexFunction(this, 'EdgeApi', {
      handler: 'edge-api',
      description: 'Konnex edge API: checkout, Stripe, Klaviyo, Twilio, webhooks (no VPC, no database)',
      environment: {
        DATA_WORKER_FUNCTION: dataWorker.functionName,
        EVENT_TABLE: eventTable.table.tableName,
        SECRETS_PATH: secretsPath,
        VERSION: props.version,
      },
      timeout: Duration.seconds(20),
    });
    const notify = new KonnexFunction(this, 'Notify', {
      handler: 'notify',
      description: 'Konnex notify: order emails (SES), storefront revalidation and the Salesforce, Klaviyo and Twilio sync',
      environment: {
        DATA_WORKER_FUNCTION: dataWorker.functionName,
        SECRETS_PATH: secretsPath,
        SITE_URL: props.siteUrl,
        ...(props.orderEmailFrom ? { ORDER_EMAIL_FROM: props.orderEmailFrom } : {}),
        ...(props.revalidateUrl ? { STOREFRONT_REVALIDATE_URL: props.revalidateUrl } : {}),
      },
      memorySize: 256,
      timeout: Duration.seconds(60),
    });
    const crmInbound = new KonnexFunction(this, 'CrmInbound', {
      handler: 'crm-inbound',
      description: 'Konnex CRM inbound: Salesforce change events from EventBridge to the event table (no VPC, no database)',
      environment: { EVENT_TABLE: eventTable.table.tableName, SECRETS_PATH: secretsPath },
      memorySize: 256,
    });
    const reconcile = new KonnexFunction(this, 'Reconcile', {
      handler: 'reconcile',
      description: 'Konnex reconcile: nightly drift check of Salesforce and Klaviyo against PostgreSQL (no VPC, no database)',
      environment: { DATA_WORKER_FUNCTION: dataWorker.functionName, SECRETS_PATH: secretsPath },
      memorySize: 256,
      timeout: Duration.minutes(5),
    });
    const adminApi = new KonnexFunction(this, 'AdminApi', {
      handler: 'admin-api',
      description: 'Konnex admin API: back-office console (in the VPC, database user konnex_console)',
      vpc: inVpc,
      environment: { ...dbEnv, DB_USER: konnex.adminDbUser },
    });
    this.functions = { dataApi, dataWorker, edgeApi, notify, crmInbound, reconcile, adminApi };
    // Admin console step 4: a reconcile asked for in the console reaches
    // Reconcile through an outbox event that Notify hands on.
    notify.addEnvironment('RECONCILE_FUNCTION', reconcile.functionName);
    reconcile.grantInvoke(notify);

    // Least privilege, function by function.
    for (const fn of [dataApi, dataWorker]) {
      database.instance.grantConnect(fn, konnex.apiDbUser);
      eventTable.table.grantWriteData(fn);
    }
    // The console's own database user; it relays its outbox rows like the others.
    database.instance.grantConnect(adminApi, konnex.adminDbUser);
    eventTable.table.grantWriteData(adminApi);
    // Outside-the-VPC functions reach PostgreSQL only through the worker.
    for (const fn of [edgeApi, notify, reconcile]) dataWorker.grantInvoke(fn);
    eventTable.table.grantWriteData(edgeApi);
    eventTable.table.grantWriteData(crmInbound);
    for (const fn of [edgeApi, notify, crmInbound, reconcile]) {
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          sid: 'ReadThirdPartyKeys',
          actions: ['ssm:GetParametersByPath'],
          // SSM authorises GetParametersByPath against the path exactly as the
          // caller passes it, trailing slash included (/konnex/demo/), so
          // allow both spellings of this stage's path and nothing else.
          resources: [secretsPath, secretsPath.replace(/\/$/, '')].map(
            (p) => `arn:${Aws.PARTITION}:ssm:${Aws.REGION}:${Aws.ACCOUNT_ID}:parameter${p}`,
          ),
        }),
      );
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          sid: 'DecryptSecureStrings',
          actions: ['kms:Decrypt'],
          resources: [`arn:${Aws.PARTITION}:kms:${Aws.REGION}:${Aws.ACCOUNT_ID}:alias/aws/ssm`],
        }),
      );
    }
    notify.addToRolePolicy(
      new iam.PolicyStatement({
        sid: 'SendOrderEmails',
        actions: ['ses:SendEmail'],
        resources: [`arn:${Aws.PARTITION}:ses:${Aws.REGION}:${Aws.ACCOUNT_ID}:identity/*`],
      }),
    );

    // The event table's stream: webhook results in, outbox events out.
    this.deadLetterQueues = [eventTable.subscribe(dataWorker, 'Inbound', 'in'), eventTable.subscribe(notify, 'Outbound', 'out')];

    // Anything an inline relay missed goes out within five minutes.
    new events.Rule(this, 'RelaySchedule', {
      description: 'Konnex: relay unsent outbox rows to the event table',
      schedule: events.Schedule.rate(Duration.minutes(5)),
      targets: [new targets.LambdaFunction(dataWorker, { event: events.RuleTargetInput.fromObject({ kind: 'relay' }), retryAttempts: 0 })],
    });

    // ---------- Phase 4: CRM and marketing ----------
    // Day-5 reminder for unused SMS welcome codes (the worker skips 20:00-09:00 UK time).
    new events.Rule(this, 'WelcomeReminderSchedule', {
      description: 'Konnex: queue welcome-code SMS reminders',
      schedule: events.Schedule.rate(Duration.hours(1)),
      targets: [new targets.LambdaFunction(dataWorker, { event: events.RuleTargetInput.fromObject({ kind: 'welcome-reminders' }), retryAttempts: 1 })],
    });
    // Nightly drift check, 02:30 UTC.
    new events.Rule(this, 'ReconcileSchedule', {
      description: 'Konnex: reconcile Salesforce and Klaviyo with PostgreSQL',
      schedule: events.Schedule.cron({ minute: '30', hour: '2' }),
      targets: [new targets.LambdaFunction(reconcile, { event: events.RuleTargetInput.fromObject({ kind: 'reconcile' }), retryAttempts: 1 })],
    });
    // Salesforce Event Relay -> partner event bus -> CrmInbound. The bus is
    // created by associating the partner event source in the EventBridge
    // console (docs/phase-4-setup.md), then named in CDK context.
    if (props.salesforceEventBus) {
      const bus = events.EventBus.fromEventBusName(this, 'SalesforceBus', props.salesforceEventBus);
      const dlq = new sqs.Queue(this, 'CrmInboundDeadLetters', {
        retentionPeriod: Duration.days(14),
        enforceSSL: true,
        encryption: sqs.QueueEncryption.SQS_MANAGED,
      });
      this.crmInboundDeadLetters = dlq;
      new events.Rule(this, 'SalesforceChanges', {
        description: 'Konnex: Salesforce Contact and Case change events',
        eventBus: bus,
        eventPattern: { source: events.Match.prefix('aws.partner/salesforce.com') },
        targets: [new targets.LambdaFunction(crmInbound, { deadLetterQueue: dlq, retryAttempts: 4, maxEventAge: Duration.hours(6) })],
      });
      Validations.of(dlq).acknowledge({ id: 'AwsSolutions-SQS3', reason: 'This queue is itself the dead-letter queue for the Salesforce rule.' });
    }

    // ---------- HTTP API ----------
    const accessLogs = new logs.LogGroup(this, 'AccessLogs', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    this.httpApi = new apigw.HttpApi(this, 'Http', {
      apiName: `konnex-${stage}`,
      description: `Konnex ${stage} API`,
      createDefaultStage: false,
    });
    this.httpApi.addStage('Live', {
      stageName: '$default',
      autoDeploy: true,
      throttle: konnex.apiThrottle,
      accessLogSettings: { destination: new apigw.LogGroupLogDestination(accessLogs) },
    });

    const authorizer = new HttpJwtAuthorizer('Cognito', auth.issuer, { jwtAudience: [auth.client.userPoolClientId] });
    const wire = (fn: KonnexFunction, routes: RouteSpec[]) => {
      // One invoke permission per function for the whole API, not one per
      // route: CloudFormation deletes per-route permissions in parallel and
      // Lambda rejects concurrent policy edits (409), which broke cdk destroy.
      const integration = new HttpLambdaIntegration(`${fn.node.id}Integration`, fn, { scopePermissionToRoute: false });
      for (const r of routes) {
        this.httpApi.addRoutes({
          path: r.path,
          methods: [apigw.HttpMethod[r.method]],
          integration,
          ...(r.auth || r.admin ? { authorizer } : {}),
        });
      }
    };
    wire(dataApi, manifest.dataApi);
    wire(edgeApi, manifest.edgeApi);
    wire(adminApi, manifest.adminApi);

    Validations.of(this.httpApi).acknowledge({
      id: 'AwsSolutions-APIG4',
      reason: 'Storefront routes are public by design (catalogue, basket by unguessable id, checkout); /account and every /admin route use the Cognito JWT authoriser.',
    });
    Validations.of(Stack.of(this)).acknowledge({
      id: 'AwsSolutions-IAM4',
      reason: 'Lambda basic and VPC execution roles are the AWS managed policies CDK attaches; everything else is scoped per function.',
    });
    Validations.of(this).acknowledge({
      id: 'AwsSolutions-IAM5',
      reason: 'Wildcards are CDK grant suffixes (stream ARNs, function versions, X-Ray) and the SES identity/* resource, which the account controls.',
    });
  }
}
