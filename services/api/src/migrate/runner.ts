import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Client } from "pg";

export type MigrateResult = { applied: string[]; alreadyApplied: number; apiRole: "created" | "updated" | "skipped" };

/**
 * Applies every db/migrations file not yet recorded in
 * konnex.schema_migration, each in its own transaction, in filename order.
 * The same files scripts/db-reset.sh applies locally; never edit one that
 * has shipped.
 */
export async function migrate(client: Client, dir: string, apiRole?: string): Promise<MigrateResult> {
  const files = (await readdir(dir)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
  const exists = (await client.query<{ t: string | null }>(`SELECT to_regclass('konnex.schema_migration')::text AS t`)).rows[0].t;
  const done = new Set<string>(
    exists ? (await client.query<{ version: string }>(`SELECT version FROM konnex.schema_migration`)).rows.map((r) => r.version) : [],
  );
  const applied: string[] = [];
  for (const f of files) {
    const version = f.replace(/\.sql$/, "");
    if (done.has(version)) continue;
    const sql = await readFile(join(dir, f), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query(`INSERT INTO konnex.schema_migration (version) VALUES ($1)`, [version]);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw new Error(`Migration ${version} failed: ${(e as Error).message}`);
    }
    applied.push(version);
  }
  const role = apiRole ? await ensureApiRole(client, apiRole) : "skipped";
  return { applied, alreadyApplied: done.size, apiRole: role };
}

/**
 * The login the API functions use: member of konnex_app (table rights from
 * 0001_init.sql) and of rds_iam, so it can only log in with an IAM token.
 * It has no password at all.
 */
export async function ensureApiRole(client: Client, role: string): Promise<"created" | "updated"> {
  if (!/^[a-z_][a-z0-9_]*$/.test(role)) throw new Error(`Bad role name ${role}`);
  const has = (await client.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [role])).rowCount;
  if (!has) await client.query(`CREATE ROLE ${role} LOGIN`);
  await client.query(`GRANT konnex_app TO ${role}`);
  const rdsIam = (await client.query(`SELECT 1 FROM pg_roles WHERE rolname = 'rds_iam'`)).rowCount;
  if (rdsIam) await client.query(`GRANT rds_iam TO ${role}`);
  await client.query(`ALTER ROLE ${role} SET search_path = konnex, public`);
  return has ? "updated" : "created";
}
