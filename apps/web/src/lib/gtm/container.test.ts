import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildContainer, containerJson, GA4_EVENTS, KLAVIYO_EVENTS, META_EVENTS, TIKTOK_EVENTS } from "./container";

const OUT = join(__dirname, "../../../gtm/konnex-container.json");
const SRC = join(__dirname, "../..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.tsx?$/.test(f) && !f.endsWith(".test.ts") ? [p] : [];
  });
}

describe("GTM container", () => {
  const c = buildContainer().containerVersion;

  it("matches the committed export (run npm run gtm:export to refresh)", () => {
    if (process.env.GTM_WRITE) writeFileSync(OUT, containerJson());
    expect(readFileSync(OUT, "utf8")).toBe(containerJson());
  });

  it("only references triggers, variables and setup tags that exist", () => {
    const triggerIds = new Set(c.trigger.map((t) => t.triggerId));
    triggerIds.add("2147479573"); // Initialization - All Pages
    const tagNames = new Set(c.tag.map((t) => t.name));
    const varNames = new Set([...c.variable.map((v) => v.name), ...c.builtInVariable.map((v) => v.name), "_event"]);
    for (const tag of c.tag) {
      for (const id of [...(tag.firingTriggerId as string[]), ...(tag.blockingTriggerId as string[])]) expect(triggerIds, `${tag.name} -> ${id}`).toContain(id);
      for (const s of (tag.setupTag as { tagName: string }[] | undefined) ?? []) expect(tagNames).toContain(s.tagName);
    }
    const json = JSON.stringify(c);
    for (const m of json.matchAll(/\{\{([^}]+)\}\}/g)) expect(varNames, m[1]).toContain(m[1]);
    expect(new Set(c.tag.map((t) => t.tagId)).size).toBe(c.tag.length);
  });

  it("keeps every non-Google tag behind ad_storage consent and a marketing-gated trigger", () => {
    const marketing = new Set(c.trigger.filter((t) => JSON.stringify(t.filter ?? []).includes("consent.marketing")).map((t) => t.triggerId));
    for (const tag of c.tag.filter((t) => t.type === "html")) {
      expect(JSON.stringify(tag.consentSettings), tag.name).toContain("ad_storage");
      for (const id of tag.firingTriggerId as string[]) expect(marketing, tag.name).toContain(id);
    }
  });

  it("has Custom HTML that parses as JavaScript", () => {
    for (const tag of c.tag.filter((t) => t.type === "html")) {
      const code = (tag.parameter as { key?: string; value?: string }[]).find((p) => p.key === "html")!.value!;
      const js = code.replace(/^<script>|<\/script>$/g, "").replace(/\{\{[^}]+\}\}/g, "null");
      expect(() => new Function(js), tag.name).not.toThrow();
    }
  });

  it("maps only events the storefront sends", () => {
    for (const m of [META_EVENTS, TIKTOK_EVENTS, KLAVIYO_EVENTS]) for (const k of Object.keys(m)) expect(GA4_EVENTS).toContain(k);
    const sent = new Set<string>();
    for (const f of sourceFiles(SRC)) for (const m of readFileSync(f, "utf8").matchAll(/\btrack\("([a-z_]+)"/g)) sent.add(m[1]);
    sent.add("sign_up"); // trackSignUp
    expect([...sent].sort()).toEqual([...GA4_EVENTS].sort());
  });
});
