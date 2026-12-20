import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyResultV2 } from "aws-lambda";
import type { ApiRequest, ApiResponse, Claims } from "./http";

/** API Gateway HTTP API (payload format 2.0) to the shared request shape. */
export function fromApiGateway(event: APIGatewayProxyEventV2WithJWTAuthorizer): ApiRequest {
  const headers: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(event.headers ?? {})) headers[k.toLowerCase()] = v;
  const body = event.body == null ? null : event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
  // Present only on routes behind the JWT authoriser, which has already
  // checked the token's signature, issuer, audience and expiry.
  const claims = (event.requestContext.authorizer?.jwt?.claims ?? null) as Claims | null;
  return {
    method: event.requestContext.http.method.toUpperCase(),
    path: event.rawPath,
    params: {},
    query: new URLSearchParams(event.rawQueryString ?? ""),
    headers,
    body,
    claims: claims?.sub ? claims : null,
  };
}

export function toApiGateway(res: ApiResponse): APIGatewayProxyResultV2 {
  const hasBody = res.body !== undefined && res.status !== 204;
  return {
    statusCode: res.status,
    headers: { ...(hasBody ? { "content-type": "application/json" } : {}), ...res.headers },
    body: hasBody ? JSON.stringify(res.body) : "",
  };
}
