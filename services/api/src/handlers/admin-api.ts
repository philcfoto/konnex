import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";
import { fromApiGateway, toApiGateway } from "../platform/apigw";
import { router } from "../platform/http";
import { adminRoutes } from "../routes/admin";

// Admin API: the back-office console's reads and writes. Runs in the VPC's
// isolated subnets and logs in to PostgreSQL as konnex_console, a separate
// database user from the shop's konnex_api (ADR 0011).
const route = router(adminRoutes);

export const handler = async (event: APIGatewayProxyEventV2WithJWTAuthorizer) => toApiGateway(await route(fromApiGateway(event)));
