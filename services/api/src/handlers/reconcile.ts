import { runBackfill, runReconcile } from "../domain/reconcile";
import { lambdaDataPort } from "../platform/data-port";
import { loadSecrets } from "../platform/secrets";

// Nightly reconcile (and on-demand backfill), outside the VPC: compares
// PostgreSQL with Salesforce and Klaviyo and logs drift to integration_issue.
// Reads PostgreSQL through the data worker.
//   { "kind": "reconcile" }                                   nightly schedule
//   { "kind": "backfill", "system": "salesforce", "limit": 500 }  run by hand
const data = lambdaDataPort(process.env.DATA_WORKER_FUNCTION!);

type Input = { kind?: "reconcile" } | { kind: "backfill"; system: "salesforce" | "klaviyo"; limit?: number };

export const handler = async (event: Input) => {
  await loadSecrets();
  if (event.kind === "backfill") return runBackfill(data, event.system, event.limit);
  return runReconcile(data);
};
