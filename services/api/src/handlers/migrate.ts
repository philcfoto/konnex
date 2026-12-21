import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createGunzip } from "node:zlib";
import pg from "pg";
import { migrate } from "../migrate/runner";
import { loadSeed } from "../migrate/seed";

/** Sent only by the migration trigger, never logged: the admin login comes from Secrets Manager outside the VPC. */
export type MigrateEvent = {
  action: "migrate" | "seed";
  admin: { host: string; port: number; username: string; password: string; dbname: string };
};

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Migration function, inside the VPC. "migrate" runs on every deploy (a
 * custom resource invokes the trigger, which invokes this); "seed" loads the
 * demo dataset from S3 (scripts/aws-seed.sh) through the free S3 gateway
 * endpoint.
 */
export const handler = async (event: MigrateEvent) => {
  const client = new pg.Client({
    host: event.admin.host,
    port: event.admin.port,
    user: event.admin.username,
    password: event.admin.password,
    database: event.admin.dbname,
    ssl: { rejectUnauthorized: true },
    statement_timeout: 600_000,
  });
  await client.connect();
  try {
    const dir = process.env.MIGRATIONS_DIR ?? join(here, "migrations");
    const result = await migrate(client, dir, {
      api: process.env.API_DB_USER ?? "konnex_api",
      admin: process.env.ADMIN_DB_USER ?? "konnex_admin",
    });
    if (event.action === "seed") {
      const obj = await new S3Client({}).send(
        new GetObjectCommand({ Bucket: process.env.SEED_BUCKET!, Key: process.env.SEED_KEY ?? "seed/seed.sql.gz" }),
      );
      const seeded = await loadSeed(client, (obj.Body as Readable).pipe(createGunzip()));
      return { ...result, seeded };
    }
    return result;
  } finally {
    await client.end();
  }
};
