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

type RouteSpec = { method: 'GET' | 'POST'; path: string; auth?: boolean };
/** The same route list the functions serve (checked by a test in services/api). */
const manifest: { dataApi: RouteSpec[]; edgeApi: RouteSpec[] } = JSON.parse(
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
}

/**
 * The HTTP API and its functions, in two zones (ADR 0009):
 *
 *   inside the VPC (PostgreSQL only)   outside the VPC (internet, no DB)
 *   - data-api: catalogue, basket ...  - edge-api: checkout, sign-up, webhooks
 *   - data-worker: commands, inbound   - notify: outbound events (SES ...)
 *     events, outbox relay schedule
 *
 * The edge calls the worker by Lambda invoke; the worker never calls out.
 */
export class Api extends Construct {
  readonly httpApi: apigw.HttpApi;
  readonly functions: Record<'dataApi' | 'dataWorker' | 'edgeApi' | 'notify', KonnexFunction>;
  readonly deadLetterQueues: sqs.Queue[];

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
      description: 'Konnex notify: order emails (SES) and storefront revalidation from outbound events',
      environment: {
        SECRETS_PATH: secretsPath,
        SITE_URL: props.siteUrl,
        ...(props.orderEmailFrom ? { ORDER_EMAIL_FROM: props.orderEmailFrom } : {}),
        ...(props.revalidateUrl ? { STOREFRONT_REVALIDATE_URL: props.revalidateUrl } : {}),
      },
      memorySize: 256,
      timeout: Duration.seconds(30),
    });
    this.functions = { dataApi, dataWorker, edgeApi, notify };

    // Least privilege, function by function.
    for (const fn of [dataApi, dataWorker]) {
      database.instance.grantConnect(fn, konnex.apiDbUser);
      eventTable.table.grantWriteData(fn);
    }
    dataWorker.grantInvoke(edgeApi);
    eventTable.table.grantWriteData(edgeApi);
    for (const fn of [edgeApi, notify]) {
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          sid: 'ReadThirdPartyKeys',
          actions: ['ssm:GetParametersByPath'],
          resources: [`arn:${Aws.PARTITION}:ssm:${Aws.REGION}:${Aws.ACCOUNT_ID}:parameter${secretsPath.replace(/\/$/, '')}`],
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
      const integration = new HttpLambdaIntegration(`${fn.node.id}Integration`, fn);
      for (const r of routes) {
        this.httpApi.addRoutes({
          path: r.path,
          methods: [apigw.HttpMethod[r.method]],
          integration,
          ...(r.auth ? { authorizer } : {}),
        });
      }
    };
    wire(dataApi, manifest.dataApi);
    wire(edgeApi, manifest.edgeApi);

    Validations.of(this.httpApi).acknowledge({
      id: 'AwsSolutions-APIG4',
      reason: 'Storefront routes are public by design (catalogue, basket by unguessable id, checkout); /account uses the Cognito JWT authoriser.',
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
