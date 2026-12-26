import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createApp, loadConfig, validatePatient } from "../server.js";

const config = {
  nodeEnv: "test",
  port: 3000,
  baseUrl: "http://localhost:3000",
  timeZone: "UTC",
  roleClaim: "https://careflow.example.com/roles",
};

function makePool(role = "clinician") {
  return {
    async query(sql) {
      if (sql.includes("count(*)::int AS total")) return { rows: [{ total: 0 }], rowCount: 1 };
      if (sql.includes("count(*) FILTER")) return { rows: [{ total: 0, admissions: 0, critical: 0 }], rowCount: 1 };
      if (sql.includes("SELECT count(*)::int AS count FROM appointments")) return { rows: [{ count: 0 }], rowCount: 1 };
      if (sql === "SELECT 1 FROM patients LIMIT 1") return { rows: [{ "?column?": 1 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return {
        async query(sql) {
          if (sql.includes("INSERT INTO patients")) {
            return {
              rows: [{
                id: "3a3f8250-7046-4f34-9a9d-b7fb6f7401aa",
                mrn: "1",
                name: "Casey Doe",
                age: 36,
                gender: "Other",
                status: "Stable",
              }],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
  };
}

async function startServer(authenticated = false, role = "clinician") {
  const app = createApp({
    pool: makePool(role),
    config,
    authMiddleware: (req, _res, next) => {
      req.oidc = {
        isAuthenticated: () => authenticated,
        user: authenticated ? { sub: "auth0|test", name: "Test User", "https://careflow.example.com/roles": [role] } : null,
      };
      next();
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("requires explicit production secrets and HTTPS endpoints", () => {
  assert.throws(() => loadConfig({ NODE_ENV: "production" }), /DATABASE_URL/);
  const env = {
    NODE_ENV: "production",
    PORT: "3000",
    DATABASE_URL: "postgres://user:pass@example.com/db",
    AUTH0_BASE_URL: "http://careflow.example.com",
    AUTH0_ISSUER_BASE_URL: "https://example.us.auth0.com/",
    AUTH0_CLIENT_ID: "client",
    AUTH0_CLIENT_SECRET: "secret",
    AUTH0_SECRET: "x".repeat(32),
    AUTH0_AUDIENCE: "https://api.example.com",
    AUTH0_ROLE_CLAIM: "https://careflow.example.com/roles",
  };
  assert.throws(() => loadConfig(env), /AUTH0_BASE_URL must use HTTPS/);
  env.AUTH0_BASE_URL = "https://careflow.example.com";
  assert.equal(loadConfig(env).nodeEnv, "production");
  assert.equal(loadConfig({}).timeZone, "Africa/Accra");
  assert.throws(() => loadConfig({ APP_TIME_ZONE: "Not/AZone" }), /APP_TIME_ZONE must be a valid IANA time zone/);
});

test("validates patient data and rejects unknown fields", () => {
  assert.deepEqual(validatePatient({
    name: "  Casey Doe ",
    age: 36,
    gender: "Other",
    status: "Stable",
    bloodType: "",
  }), {
    name: "Casey Doe",
    age: 36,
    gender: "Other",
    status: "Stable",
    bloodType: null,
  });
  assert.throws(() => validatePatient({ name: "Casey", gender: "Other", isAdmin: true }), /Unknown field/);
  assert.throws(() => validatePatient({ name: "Casey", gender: "Other", age: "36" }), /Age must be an integer/);
  assert.throws(() => validatePatient({ name: "Casey", gender: "Other", status: "Unknown" }), /Invalid patient status/);
  assert.throws(() => validatePatient({ name: "Casey", gender: "Other", admitted: "2026-02-31" }), /valid YYYY-MM-DD/);
});

test("health endpoints are public while patient data requires login and a role", async () => {
  const unauthenticated = await startServer(false);
  try {
    const health = await fetch(`${unauthenticated.baseUrl}/healthz`);
    assert.equal(health.status, 200);
    const patients = await fetch(`${unauthenticated.baseUrl}/api/patients`);
    assert.equal(patients.status, 401);
  } finally {
    await unauthenticated.close();
  }

  const authenticated = await startServer(true);
  try {
    const patients = await fetch(`${authenticated.baseUrl}/api/patients`);
    assert.equal(patients.status, 200);
    assert.match(patients.headers.get("cache-control"), /no-store/);
    assert.deepEqual(await patients.json(), {
      data: [],
      pagination: { page: 1, pageSize: 25, total: 0 },
    });
    const invalidPagination = await fetch(`${authenticated.baseUrl}/api/patients?pageSize=1000`);
    assert.equal(invalidPagination.status, 400);
  } finally {
    await authenticated.close();
  }
});

test("patient changes require an allowed role and same-origin request", async () => {
  const nurse = await startServer(true, "nurse");
  try {
    const response = await fetch(`${nurse.baseUrl}/api/patients`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({ name: "Casey Doe", gender: "Other" }),
    });
    assert.equal(response.status, 403);
    const reports = await fetch(`${nurse.baseUrl}/api/reports/summary`);
    assert.equal(reports.status, 403);
  } finally {
    await nurse.close();
  }

  const clinician = await startServer(true, "clinician");
  try {
    const crossOrigin = await fetch(`${clinician.baseUrl}/api/patients`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://attacker.example" },
      body: JSON.stringify({ name: "Casey Doe", gender: "Other" }),
    });
    assert.equal(crossOrigin.status, 403);
    const created = await fetch(`${clinician.baseUrl}/api/patients`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({ name: "Casey Doe", age: 36, gender: "Other", status: "Stable" }),
    });
    assert.equal(created.status, 201);
    assert.equal((await created.json()).name, "Casey Doe");
  } finally {
    await clinician.close();
  }
});

test("serves the authenticated dashboard shell", async () => {
  const instance = await startServer(true);
  try {
    const response = await fetch(`${instance.baseUrl}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/html/);
    assert.match(await response.text(), /CareFlow/);
  } finally {
    await instance.close();
  }
});
