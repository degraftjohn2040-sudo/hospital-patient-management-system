import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { Pool } from "pg";
import { createApp } from "../server.js";
import { migrate } from "../migrate.js";

const databaseUrl = process.env.TEST_DATABASE_URL;

test("PostgreSQL migrations, patient API, and audit trail", { skip: !databaseUrl }, async () => {
  const pool = new Pool({ connectionString: databaseUrl });
  await migrate(pool);
  await pool.query("TRUNCATE audit_events, patients RESTART IDENTITY");
  const config = {
    nodeEnv: "test",
    baseUrl: "http://localhost:3000",
    roleClaim: "https://careflow.example.com/roles",
  };
  const app = createApp({
    pool,
    config,
    authMiddleware: (req, _res, next) => {
      req.oidc = {
        isAuthenticated: () => true,
        user: { sub: "auth0|integration", name: "Integration User", [config.roleClaim]: ["clinician"] },
      };
      next();
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    assert.equal((await fetch(`${baseUrl}/readyz`)).status, 200);
    const createdResponse = await fetch(`${baseUrl}/api/patients`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({
        name: "Integration Patient",
        age: 48,
        gender: "Other",
        status: "Observation",
        diagnosis: "Synthetic integration record",
      }),
    });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.match(created.mrn, /^MRN-/);

    const listed = await fetch(`${baseUrl}/api/patients?search=Integration&page=1&pageSize=10`);
    assert.equal(listed.status, 200);
    assert.equal((await listed.json()).pagination.total, 1);
    assert.equal((await (await fetch(`${baseUrl}/api/dashboard`)).json()).total, 1);

    const updated = await fetch(`${baseUrl}/api/patients/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({ status: "Stable" }),
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).status, "Stable");

    const audit = await pool.query("SELECT action, metadata FROM audit_events ORDER BY id");
    assert.deepEqual(audit.rows.map((row) => row.action), [
      "create_patient",
      "list_patients",
      "view_dashboard",
      "update_patient",
    ]);
    assert.ok(audit.rows.every((row) => !JSON.stringify(row.metadata).includes("Synthetic integration record")));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await pool.query("TRUNCATE audit_events, patients RESTART IDENTITY");
    await pool.end();
  }
});
