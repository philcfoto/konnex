import { Duration, RemovalPolicy, Validations } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as sources from 'aws-cdk-lib/aws-lambda-event-sources';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';

/**
 * The event table (ADR 0005): the bridge between the data functions inside
 * the VPC and the integration functions outside it. One item per event,
 * keyed by its id so a duplicate write is refused; a stream fans items out
 * by direction. Provisioned at 5/5 to stay inside DynamoDB's always-free 25
 * units; items expire after 30 days.
 */
export class EventTable extends Construct {
  readonly table: dynamodb.Table;

  constructor(scope: Construct, id: string, props: { ephemeral: boolean }) {
    super(scope, id);
    this.table = new dynamodb.Table(this, 'Table', {
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PROVISIONED,
      readCapacity: 5,
      writeCapacity: 5,
      stream: dynamodb.StreamViewType.NEW_IMAGE,
      timeToLiveAttribute: 'expiresAt',
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      removalPolicy: props.ephemeral ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
    });
    Validations.of(this.table).acknowledge({
      id: 'AwsSolutions-DDB3',
      reason: 'Events are transient (30-day TTL) and PostgreSQL is the system of record; point-in-time recovery would only add cost.',
    });
  }

  /**
   * Subscribes a function to one direction of the stream, with a filter so
   * it is only invoked for its own events, partial-batch retries and a
   * dead-letter queue for anything that still fails.
   */
  subscribe(fn: lambda.IFunction, id: string, direction: 'out' | 'in'): sqs.Queue {
    const dlq = new sqs.Queue(this, `${id}Dlq`, {
      retentionPeriod: Duration.days(14),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });
    Validations.of(dlq).acknowledge({ id: 'AwsSolutions-SQS3', reason: 'This queue is itself the dead-letter queue for the stream consumer.' });
    fn.addEventSource(
      new sources.DynamoEventSource(this.table, {
        startingPosition: lambda.StartingPosition.LATEST,
        batchSize: 10,
        maxBatchingWindow: Duration.seconds(1),
        retryAttempts: 3,
        bisectBatchOnError: true,
        reportBatchItemFailures: true,
        onFailure: new sources.SqsDlq(dlq),
        filters: [
          lambda.FilterCriteria.filter({
            eventName: lambda.FilterRule.isEqual('INSERT'),
            dynamodb: { NewImage: { direction: { S: lambda.FilterRule.isEqual(direction) } } },
          }),
        ],
      }),
    );
    return dlq;
  }
}
