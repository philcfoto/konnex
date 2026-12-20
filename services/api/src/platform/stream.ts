import { unmarshall } from "@aws-sdk/util-dynamodb";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import type { DynamoDBBatchResponse, DynamoDBStreamEvent } from "aws-lambda";
import type { EventRecord } from "./events";

/** Turns a DynamoDB stream record (NEW_IMAGE) back into an EventRecord. */
export function recordFromStream(image: Record<string, AttributeValue>): EventRecord {
  const item = unmarshall(image);
  return {
    id: item.pk,
    direction: item.direction,
    type: item.type,
    aggregate: item.aggregate,
    payload: item.payload ?? {},
    createdAt: item.createdAt,
  };
}

/**
 * Processes a stream batch, reporting failures item by item so Lambda
 * retries only from the first failed record (ReportBatchItemFailures).
 */
export async function eachStreamRecord(event: DynamoDBStreamEvent, fn: (e: EventRecord) => Promise<unknown>): Promise<DynamoDBBatchResponse> {
  for (const r of event.Records) {
    if (r.eventName !== "INSERT" || !r.dynamodb?.NewImage) continue;
    const e = recordFromStream(r.dynamodb.NewImage as Record<string, AttributeValue>);
    try {
      const result = await fn(e);
      console.log(JSON.stringify({ level: "INFO", msg: "event handled", id: e.id, type: e.type, result }));
    } catch (err) {
      console.error(JSON.stringify({ level: "ERROR", msg: "event failed", id: e.id, type: e.type, err: String(err) }));
      return { batchItemFailures: [{ itemIdentifier: r.dynamodb.SequenceNumber! }] };
    }
  }
  return { batchItemFailures: [] };
}
