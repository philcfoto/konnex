import "server-only";
import { Pool, type PoolClient, type QueryResultRow } from "pg";

// One pool per server process. Locally it points at the phase 1 database;
// in AWS the same queries run inside the VPC data functions (see ADR 0008).
const globalForPg = globalThis as unknown as { konnexPool?: Pool };

function pool(): Pool {
  if (!globalForPg.konnexPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not set. Copy apps/web/.env.example to apps/web/.env.local.");
    }
    globalForPg.konnexPool = new Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX ?? 5),
      idleTimeoutMillis: 10_000,
      // Every query runs in the konnex schema, like the migrations.
      options: "-c search_path=konnex,public",
    });
  }
  return globalForPg.konnexPool;
}

export async function query<T extends QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await pool().query<T>(text, params);
  return res.rows;
}

/** Runs fn in a transaction; rolls back on any error. */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
