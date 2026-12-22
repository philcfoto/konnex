import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Client } from "pg";

type RoleResult = "created" | "updated" | "skipped";
export type MigrateResult = { applied: string[]; alreadyApplied: number; apiRole: RoleResult; adminRole: RoleResult };

/** Database logins the functions use, by role name. */
export type Logins = { api?: string; admin?: string };

/**
 * Applies every db/migrations file not yet recorded in
 * konnex.schema_migration, each in its own transaction, in filename order.
 * The same files scripts/db-reset.sh applies locally; never edit one that
 * has shipped.
 */
export async function migrate(client: Client, dir: string, logins: Logins = {}): Promise<MigrateResult> {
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
  const apiRole = logins.api ? await ensureLoginRole(client, logins.api, "konnex_app") : "skipped";
  const adminRole = logins.admin ? await ensureLoginRole(client, logins.admin, "konnex_admin_app") : "skipped";
  return { applied, alreadyApplied: done.size, apiRole, adminRole };
}

/**
 * A login a set of functions uses: member of one group role that holds its
 * table rights (konnex_app from 0001_init.sql for the API, konnex_admin_app
 * from 0013_admin.sql for the admin console) and of rds_iam, so it can only
 * log in with an IAM token. It has no password at all.
 */
export async function ensureLoginRole(client: Client, role: string, memberOf: "konnex_app" | "konnex_admin_app"): Promise<"created" | "updated"> {
  if (!/^[a-z_][a-z0-9_]*$/.test(role)) throw new Error(`Bad role name ${role}`);
  // rds_iam turns password login off, so it must never reach the owner this runs as.
  const me = (await client.query<{ u: string }>(`SELECT session_user::text AS u`)).rows[0].u;
  if (role === me) throw new Error(`${role} is the database owner; give the function a login of its own`);
  const has = (await client.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [role])).rowCount;
  if (!has) await client.query(`CREATE ROLE ${role} LOGIN`);
  await client.query(`GRANT ${memberOf} TO ${role}`);
  const rdsIam = (await client.query(`SELECT 1 FROM pg_roles WHERE rolname = 'rds_iam'`)).rowCount;
  if (rdsIam) await client.query(`GRANT rds_iam TO ${role}`);
  await client.query(`ALTER ROLE ${role} SET search_path = konnex, public`);
  return has ? "updated" : "created";
}
