import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Client } from "pg";
import { from as copyFrom } from "pg-copy-streams";

/**
 * Loads seed/out/seed.sql (written for psql) through node-postgres: plain
 * SQL runs as queries, COPY ... FROM stdin blocks stream through COPY, and
 * psql meta-commands (\set) are skipped. Used by the migration Lambda to
 * load the demo data into RDS, where psql can't reach.
 */
export async function loadSeed(client: Client, input: Readable): Promise<{ statements: number; copies: number; rows: number }> {
  const lines = createInterface({ input, crlfDelay: Infinity });
  let sql: string[] = [];
  let copy: { stmt: string; rows: string[] } | null = null;
  const stats = { statements: 0, copies: 0, rows: 0 };

  const flushSql = async () => {
    const text = sql.join("\n").trim();
    sql = [];
    if (text) {
      await client.query(text);
      stats.statements++;
    }
  };

  for await (const line of lines) {
    if (copy) {
      if (line === "\\.") {
        const data = copy.rows.join("\n") + (copy.rows.length ? "\n" : "");
        await pipeline(Readable.from([data]), client.query(copyFrom(copy.stmt)));
        stats.copies++;
        stats.rows += copy.rows.length;
        copy = null;
      } else {
        copy.rows.push(line);
      }
      continue;
    }
    if (line.startsWith("\\")) continue;
    if (/^COPY .+ FROM stdin;$/.test(line)) {
      await flushSql();
      copy = { stmt: line.replace(/;$/, ""), rows: [] };
      continue;
    }
    sql.push(line);
  }
  await flushSql();
  return stats;
}
