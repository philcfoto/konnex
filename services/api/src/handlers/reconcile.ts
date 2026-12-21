import { runJob, type RunRequest } from "../domain/reconcile";
import { lambdaDataPort } from "../platform/data-port";
import { loadSecrets } from "../platform/secrets";

// Nightly reconcile (and backfill), outside the VPC: compares PostgreSQL
// with Salesforce and Klaviyo and logs drift to integration_issue. Reads
// PostgreSQL through the data worker. Every run is recorded in
// integration_run for the admin console.
//   { "kind": "reconcile" }                                   nightly schedule
//   { "kind": "backfill", "system": "salesforce", "limit": 500 }  by hand
//   ... "trigger": "admin", "requestedBy": "..."                 from the console, via Notify
const data = lambdaDataPort(process.env.DATA_WORKER_FUNCTION!);

export const handler = async (event: RunRequest) => {
  await loadSecrets();
  return runJob(data, event);
};
