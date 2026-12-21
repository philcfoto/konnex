import { describe, expect, it } from "vitest";
import { dataCommands } from "../src/domain/commands";
import { routeKeys } from "../src/platform/http";
import { adminRoutes } from "../src/routes/admin";
import { dataRoutes } from "../src/routes/data";
import { edgeRoutes } from "../src/routes/edge";
import manifest from "../src/routes/manifest.json";

type Spec = { method: string; path: string; auth?: boolean; admin?: boolean };
const keys = (specs: Spec[]) => specs.map((r) => `${r.method} ${r.path}`);

describe("route manifest (what CDK wires into API Gateway)", () => {
  it("matches the data API routes, including which need sign-in", () => {
    expect(keys(manifest.dataApi)).toEqual(routeKeys(dataRoutes));
    expect((manifest.dataApi as Spec[]).filter((r) => r.auth).map((r) => r.path)).toEqual(dataRoutes.filter((r) => r.auth).map((r) => r.path));
  });
  it("matches the edge API routes", () => {
    expect(keys(manifest.edgeApi)).toEqual(routeKeys(edgeRoutes(dataCommands)));
  });
  it("matches the admin API routes, every one behind the admin group", () => {
    expect(keys(manifest.adminApi)).toEqual(routeKeys(adminRoutes));
    expect(adminRoutes.every((r) => r.admin)).toBe(true);
    expect((manifest.adminApi as Spec[]).every((r) => r.admin)).toBe(true);
  });
});
