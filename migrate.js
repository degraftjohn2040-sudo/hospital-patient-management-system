import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

const root = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(root, "migrations");

export async function migrate(pool) {
  const migrationFiles = (await readdir(migrationsDir))
    .filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
    .sort();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [741_002_189]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(100) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    for (const filename of migrationFiles) {
      const version = filename.replace(/\.sql$/, "");
      const existing = await client.query("SELECT version FROM schema_migrations WHERE version = $1", [version]);
      if (existing.rowCount > 0) continue;
      const migration = await readFile(path.join(migrationsDir, filename), "utf8");
      await client.query(migration);
      await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [version]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: true } : undefined,
    max: 1,
    connectionTimeoutMillis: 5_000,
    application_name: "careflow-migrations",
  });
  try {
    await migrate(pool);
    console.log("Database migrations are up to date");
  } finally {
    await pool.end();
  }
}
