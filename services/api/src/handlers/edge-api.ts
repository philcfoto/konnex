import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";
import { fromApiGateway, toApiGateway } from "../platform/apigw";
import { lambdaDataPort } from "../platform/data-port";
import { router } from "../platform/http";
import { loadSecrets } from "../platform/secrets";
import { edgeRoutes } from "../routes/edge";

// Edge API: checkout, payments, sign-ups and webhooks. Runs outside the VPC
// so it can reach Stripe, Klaviyo and Twilio without a NAT gateway; reaches
// the database only through the data worker.
const route = router(edgeRoutes(lambdaDataPort(process.env.DATA_WORKER_FUNCTION!)));

export const handler = async (event: APIGatewayProxyEventV2WithJWTAuthorizer) => {
  await loadSecrets();
  return toApiGateway(await route(fromApiGateway(event)));
};
