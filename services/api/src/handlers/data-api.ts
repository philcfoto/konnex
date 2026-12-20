import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";
import { fromApiGateway, toApiGateway } from "../platform/apigw";
import { router } from "../platform/http";
import { dataRoutes } from "../routes/data";

// Data API: catalogue, search, stock, basket, discount, events, orders and
// account. Runs in the VPC's isolated subnets next to PostgreSQL.
const route = router(dataRoutes);

export const handler = async (event: APIGatewayProxyEventV2WithJWTAuthorizer) => toApiGateway(await route(fromApiGateway(event)));
