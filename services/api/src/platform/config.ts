import type { IntegrationModes } from "@konnex/commerce/types";

/** True inside AWS Lambda. */
export const inLambda = () => !!process.env.AWS_LAMBDA_FUNCTION_NAME;

/** "local" runs everything in one process; "aws" uses DynamoDB and Lambda-to-Lambda calls. */
export const runtime = (): "local" | "aws" => (inLambda() ? "aws" : "local");

export function eventsMode(): IntegrationModes["events"] {
  return process.env.EVENT_TABLE ? "dynamodb" : "in-process";
}
