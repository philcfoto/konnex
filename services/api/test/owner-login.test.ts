import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { restorePasswordLogin } from "../src/migrate/connect";
import { ensureLoginRole } from "../src/migrate/runner";

// Rebuilds, inside a transaction that is rolled back, what the console's
// setup did to the RDS owner when both were called konnex_admin.
describe.skipIf(!process.env.DATABASE_URL)("database owner login", () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  beforeAll(async () => {
    await client.connect();
  });
  afterAll(() => client.end());

  it("takes the owner back out of rds_iam", async () => {
    await client.query("BEGIN");
    try {
      await client.query(`
        CREATE ROLE rds_iam; CREATE ROLE rds_superuser CREATEROLE;
        GRANT rds_iam TO rds_superuser WITH ADMIN OPTION;
        CREATE ROLE owner_test LOGIN CREATEROLE; GRANT rds_superuser TO owner_test;
        SET LOCAL ROLE owner_test;
        GRANT rds_iam TO owner_test;`);
      const direct = async () =>
        (await client.query(`SELECT 1 FROM pg_auth_members WHERE member = 'owner_test'::regrole AND roleid = 'rds_iam'::regrole`)).rowCount;
      expect(await direct()).toBe(1);
      expect(await restorePasswordLogin(client)).toBe(true);
      expect(await direct()).toBe(0);
    } finally {
      await client.query("ROLLBACK");
    }
  });

  it("never gives a function the owner's login", async () => {
    const me = (await client.query<{ u: string }>("SELECT session_user::text AS u")).rows[0].u;
    await expect(ensureLoginRole(client, me, "konnex_admin_app")).rejects.toThrow("is the database owner");
  });
});
