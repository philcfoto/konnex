import type { EventBridgeEvent } from "aws-lambda";
import { salesforceToInbound, type SalesforceBridgeEvent } from "../domain/crm-inbound";
import { eventBus } from "../platform/events";
import { loadSecrets } from "../platform/secrets";

// Salesforce -> Konnex, outside the VPC. Salesforce Event Relay publishes
// Change Data Capture events (Contact, Case) to an EventBridge partner event
// bus; a rule invokes this function. It needs no public endpoint and no
// shared secret: only Salesforce can publish to that partner event source.
// Each change becomes an inbound record on the event table, applied to
// PostgreSQL by the data worker. The event id makes a redelivery a no-op.
export const handler = async (event: EventBridgeEvent<string, unknown>) => {
  await loadSecrets();
  const records = salesforceToInbound(event as unknown as SalesforceBridgeEvent, process.env.SALESFORCE_INTEGRATION_USER_ID);
  let queued = 0;
  for (const r of records) if (await eventBus().put(r)) queued++;
  console.log(JSON.stringify({ level: "INFO", msg: "salesforce change", type: event["detail-type"], records: records.length, queued }));
  return { records: records.length, queued };
};
