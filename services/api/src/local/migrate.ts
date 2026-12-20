import pg from "pg";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "../migrate/runner";

// Applies any new migrations to DATABASE_URL without dropping anything (the
// same runner the migration Lambda uses). scripts/db-reset.sh still
// rebuilds from nothing.
const here = dirname(fileURLToPath(import.meta.url));
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const r = await migrate(client, join(here, "../../../../db/migrations"));
  console.log(r.applied.length ? `Applied ${r.applied.join(", ")}` : `Up to date (${r.alreadyApplied} migrations)`);
} finally {
  await client.end();
}
