import { Signer } from "@aws-sdk/rds-signer";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";

export type Owner = { host: string; port: number; username: string; password: string; dbname: string };

/**
 * Connects as the database owner with its password. If the server refuses
 * the password, the owner may have been made a member of rds_iam, which
 * turns password login off: until December 2026 the admin console shared the
 * owner's name and its setup did exactly that. An IAM token still works
 * then, so log in with one and undo the membership.
 */
export async function connectAsOwner(owner: Owner): Promise<pg.Client> {
  const open = async (password: string) => {
    const client = new pg.Client({
      host: owner.host,
      port: owner.port,
      user: owner.username,
      password,
      database: owner.dbname,
      ssl: { rejectUnauthorized: true },
      statement_timeout: 600_000,
    });
    try {
      await client.connect();
    } catch (e) {
      await client.end().catch(() => {});
      throw e;
    }
    return client;
  };

  try {
    return await open(owner.password);
  } catch (e) {
    if (!isAuthFailure(e)) throw e;
    console.log(JSON.stringify({ level: "WARN", msg: "owner password refused, trying an IAM token" }));
  }
  const signer = new Signer({ hostname: owner.host, port: owner.port, username: owner.username, region: process.env.AWS_REGION });
  // The IAM permission may have been added seconds ago in the same deploy.
  for (let attempt = 1; ; attempt++) {
    try {
      const client = await open(await signer.getAuthToken());
      const restored = await restorePasswordLogin(client);
      console.log(JSON.stringify({ level: "INFO", msg: "logged in with an IAM token", passwordLoginRestored: restored }));
      return client;
    } catch (e) {
      if (!isAuthFailure(e) || attempt === 6) throw e;
      await sleep(10_000);
    }
  }
}

const isAuthFailure = (e: unknown) => ["28000", "28P01"].includes((e as { code?: string }).code ?? "");

/** Takes the current user out of rds_iam. True once it can use its password again. */
export async function restorePasswordLogin(client: pg.ClientBase): Promise<boolean> {
  const grants = async () =>
    (await client.query<{ grantor: string }>(
      `SELECT quote_ident(b.rolname) AS grantor
         FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid JOIN pg_roles b ON b.oid = m.grantor
        WHERE m.member = (SELECT oid FROM pg_roles WHERE rolname = current_user) AND g.rolname = 'rds_iam'`,
    )).rows;
  for (const { grantor } of await grants()) {
    // A failure here must not stop the migration: the token login still works next time.
    await client.query(`REVOKE rds_iam FROM CURRENT_USER GRANTED BY ${grantor}`)
      .catch((e: Error) => console.log(JSON.stringify({ level: "WARN", msg: "revoke failed", err: e.message })));
  }
  await client.query(`ALTER ROLE CURRENT_USER RESET search_path`);
  return (await grants()).length === 0;
}
