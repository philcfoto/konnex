import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import type { CloudFormationCustomResourceEvent } from "aws-lambda";

/**
 * Custom resource handler, outside the VPC, run on every deploy. It reads
 * the RDS admin secret (Secrets Manager isn't reachable from the isolated
 * subnets without a paid interface endpoint) and invokes the migration
 * function inside the VPC with it. The password goes only into that one
 * invoke payload; it is never logged or written to CloudFormation.
 */
export const handler = async (event: CloudFormationCustomResourceEvent | { action: "migrate" | "seed" | "grow" }) => {
  const isCfn = "RequestType" in event;
  if (isCfn && event.RequestType === "Delete") return { PhysicalResourceId: event.PhysicalResourceId };
  const action = isCfn ? "migrate" : event.action;
  const secret = await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: process.env.DB_SECRET_ARN! }));
  const admin = JSON.parse(secret.SecretString!);
  const res = await new LambdaClient({}).send(
    new InvokeCommand({
      FunctionName: process.env.MIGRATE_FUNCTION!,
      Payload: new TextEncoder().encode(JSON.stringify({ action, admin })),
    }),
  );
  const body = new TextDecoder().decode(res.Payload);
  if (res.FunctionError) throw new Error(`Migration failed: ${body}`);
  console.log(JSON.stringify({ level: "INFO", msg: `${action} finished`, result: JSON.parse(body) }));
  const physicalId = isCfn && event.RequestType === "Update" ? event.PhysicalResourceId : "konnex-db-migrations";
  return { PhysicalResourceId: physicalId, Data: { Result: body.slice(0, 1000) } };
};
