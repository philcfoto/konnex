import { describe, expect, it } from "vitest";
import { fromApiGateway, toApiGateway } from "../src/platform/apigw";
import { issueDevToken, verifyDevToken } from "../src/platform/dev-auth";
import { ApiError } from "../src/platform/errors";
import { json, router, type ApiRequest } from "../src/platform/http";

const req = (method: string, path: string, extra: Partial<ApiRequest> = {}): ApiRequest => ({
  method, path, params: {}, query: new URLSearchParams(), headers: {}, body: null, claims: null, ...extra,
});

describe("router", () => {
  const route = router([
    { method: "GET", path: "/stock/{slug}", handler: async (r) => json({ slug: r.params.slug }) },
    { method: "GET", path: "/boom", handler: async () => { throw new ApiError(409, "Sold out", { field: "sku" }); } },
    { method: "GET", path: "/crash", handler: async () => { throw new Error("db down"); } },
    { method: "GET", path: "/account", auth: true, handler: async (r) => json({ sub: r.claims!.sub }) },
  ]);

  it("matches path parameters", async () => {
    expect((await route(req("GET", "/stock/tent-a"))).body).toEqual({ slug: "tent-a" });
  });
  it("answers 404 and 405", async () => {
    expect((await route(req("GET", "/nope"))).status).toBe(404);
    expect((await route(req("POST", "/stock/x"))).status).toBe(405);
  });
  it("turns ApiError into its status and extra fields", async () => {
    expect(await route(req("GET", "/boom"))).toMatchObject({ status: 409, body: { error: "Sold out", field: "sku" } });
  });
  it("hides unexpected errors behind a 500", async () => {
    expect(await route(req("GET", "/crash"))).toMatchObject({ status: 500, body: { error: "Something went wrong" } });
  });
  it("requires claims on auth routes", async () => {
    expect((await route(req("GET", "/account"))).status).toBe(401);
    expect((await route(req("GET", "/account", { claims: { sub: "abc" } }))).body).toEqual({ sub: "abc" });
  });
});

describe("API Gateway adapter", () => {
  it("decodes base64 bodies and lower-cases headers", () => {
    const r = fromApiGateway({
      rawPath: "/webhooks/stripe",
      rawQueryString: "a=1",
      headers: { "Stripe-Signature": "t=1" },
      body: Buffer.from('{"x":1}').toString("base64"),
      isBase64Encoded: true,
      requestContext: { http: { method: "post" } },
    } as never);
    expect(r).toMatchObject({ method: "POST", path: "/webhooks/stripe", body: '{"x":1}', headers: { "stripe-signature": "t=1" }, claims: null });
    expect(r.query.get("a")).toBe("1");
  });
  it("reads claims from the JWT authoriser", () => {
    const r = fromApiGateway({
      rawPath: "/account", headers: {}, requestContext: { http: { method: "GET" }, authorizer: { jwt: { claims: { sub: "u1", email: "a@example.com" } } } },
    } as never);
    expect(r.claims).toEqual({ sub: "u1", email: "a@example.com" });
  });
  it("serialises JSON and leaves 204 empty", () => {
    expect(toApiGateway({ status: 200, body: { a: 1 } })).toMatchObject({ statusCode: 200, body: '{"a":1}' });
    expect(toApiGateway({ status: 204 })).toMatchObject({ statusCode: 204, body: "" });
  });
});

describe("local dev tokens", () => {
  it("round-trips and rejects tampering", () => {
    const t = issueDevToken({ sub: "s1", email: "a@example.com", email_verified: true });
    expect(verifyDevToken(t)).toMatchObject({ sub: "s1", email: "a@example.com" });
    expect(verifyDevToken(t.slice(0, -2) + "xx")).toBeNull();
    expect(verifyDevToken("eyJhbGciOi.x.y")).toBeNull();
  });
  it("rejects expired tokens", () => {
    expect(verifyDevToken(issueDevToken({ sub: "s1" }, -10))).toBeNull();
  });
});

describe("catalogue helpers", () => {
  it("splits the seed description back into features", async () => {
    const { featuresFrom } = await import("../src/domain/features");
    expect(featuresFrom("Built for hills.", "Built for hills. Drop-tail hem. Recycled face fabric.")).toEqual(["Drop-tail hem", "Recycled face fabric"]);
  });
});
