import type { DynamoDBStreamEvent } from "aws-lambda";
import { handleOutbound } from "../domain/notify";
import { loadSecrets } from "../platform/secrets";
import { eachStreamRecord } from "../platform/stream";

// Integration function, outside the VPC: outbound events from the stream
// (filtered to direction = out in the event source mapping).
export const handler = async (event: DynamoDBStreamEvent) => {
  await loadSecrets();
  return eachStreamRecord(event, handleOutbound);
};
