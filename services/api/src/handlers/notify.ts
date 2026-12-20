import type { DynamoDBStreamEvent } from "aws-lambda";
import { handleOutbound } from "../domain/notify";
import { lambdaDataPort } from "../platform/data-port";
import { loadSecrets } from "../platform/secrets";
import { eachStreamRecord } from "../platform/stream";

// Integration function, outside the VPC: outbound events from the stream
// (filtered to direction = out in the event source mapping). Order email,
// storefront revalidation and the Salesforce / Klaviyo / Twilio sync. It
// reads customer snapshots through the data worker (Lambda invoke).
const data = lambdaDataPort(process.env.DATA_WORKER_FUNCTION!);

export const handler = async (event: DynamoDBStreamEvent) => {
  await loadSecrets();
  return eachStreamRecord(event, (e) => handleOutbound(e, data));
};
