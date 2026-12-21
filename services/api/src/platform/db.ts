import { Signer } from "@aws-sdk/rds-signer";
import pg, { type PoolClient, type QueryResultRow } from "pg";

// One pool per process (one Lambda instance serves one request at a time, so
// it keeps a single connection; the local server shares a small pool).
//
// Locally: DATABASE_URL, a plain password connection.
// In AWS: DB_HOST etc. and IAM database authentication. The token is signed
// locally with the function's role (no network call), so a function in an
// isolated subnet with no NAT gateway can still log in, and no database
// password exists anywhere in the API (ADR 0009).
let pool: pg.Pool | undefined;

// JIT compiling a listing query took five times as long as running it, and
// every query here is short, so it is off for the API's connections.
const OPTIONS = "-c search_path=konnex,public -c jit=off";

export function getPool(): pg.Pool {
  if (pool) return pool;
  const url = process.env.DATABASE_URL;
  if (url) {
    pool = new pg.Pool({
      connectionString: url,
      max: Number(process.env.PG_POOL_MAX ?? 5),
      idleTimeoutMillis: 10_000,
      options: OPTIONS,
    });
  } else if (process.env.DB_HOST) {
    const host = process.env.DB_HOST;
    const port = Number(process.env.DB_PORT ?? 5432);
    const user = process.env.DB_USER ?? "konnex_api";
    const signer = new Signer({ hostname: host, port, username: user, region: process.env.AWS_REGION });
    pool = new pg.Pool({
      host,
      port,
      user,
      database: process.env.DB_NAME ?? "konnex",
      // RDS requires TLS; the Lambda runtime's CA bundle is loaded with
      // NODE_EXTRA_CA_CERTS=/var/runtime/ca-cert.pem (set in CDK).
      ssl: { rejectUnauthorized: true },
      password: () => signer.getAuthToken(),
      max: Number(process.env.PG_POOL_MAX ?? 1),
      idleTimeoutMillis: 60_000,
      options: OPTIONS,
    });
  } else {
    throw new Error("Set DATABASE_URL (local) or DB_HOST (AWS). See services/api/README.md.");
  }
  pool.on("error", (err) => console.error(JSON.stringify({ level: "ERROR", msg: "idle pg client error", err: String(err) })));
  return pool;
}

export async function query<T extends QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await getPool().query<T>(text, params)).rows;
}

/** Runs fn in a transaction; rolls back on any error. */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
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

export async function closePool(): Promise<void> {
  await pool?.end();
  pool = undefined;
}
