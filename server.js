import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { auth } from "express-openid-connect";
import { Pool } from "pg";
import { mountClinicalRoutes } from "./clinical-routes.js";
import { validUuid } from "./validation.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, "public");
const statuses = new Set(["Stable", "Observation", "Critical", "Discharged"]);
const genders = new Set(["Female", "Male", "Other"]);
const bloodTypes = new Set(["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]);
const fields = {
  name: "name",
  age: "age",
  gender: "gender",
  bloodType: "blood_type",
  phone: "phone",
  email: "email",
  diagnosis: "diagnosis",
  status: "status",
  room: "room",
  doctor: "doctor",
  admitted: "admitted",
  allergies: "allergies",
};

function requiredEnv(name, env = process.env) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function loadConfig(env = process.env) {
  const config = {
    nodeEnv: env.NODE_ENV || "development",
    port: Number(env.PORT || 3000),
    databaseUrl: env.DATABASE_URL,
    baseUrl: env.AUTH0_BASE_URL,
    issuerBaseUrl: env.AUTH0_ISSUER_BASE_URL,
    clientId: env.AUTH0_CLIENT_ID,
    clientSecret: env.AUTH0_CLIENT_SECRET,
    sessionSecret: env.AUTH0_SECRET,
    audience: env.AUTH0_AUDIENCE,
    roleClaim: env.AUTH0_ROLE_CLAIM || "https://careflow.example.com/roles",
    timeZone: env.APP_TIME_ZONE || "Africa/Accra",
  };
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: config.timeZone });
  } catch {
    throw new Error("APP_TIME_ZONE must be a valid IANA time zone");
  }
  if (config.nodeEnv === "production") {
    for (const name of ["DATABASE_URL", "AUTH0_BASE_URL", "AUTH0_ISSUER_BASE_URL", "AUTH0_CLIENT_ID", "AUTH0_CLIENT_SECRET", "AUTH0_SECRET", "AUTH0_AUDIENCE"]) {
      requiredEnv(name, env);
    }
    if (config.sessionSecret.length < 32) throw new Error("AUTH0_SECRET must contain at least 32 characters");
    if (!["postgres:", "postgresql:"].includes(new URL(config.databaseUrl).protocol)) {
      throw new Error("DATABASE_URL must use PostgreSQL");
    }
    for (const name of ["AUTH0_BASE_URL", "AUTH0_ISSUER_BASE_URL"]) {
      const value = new URL(config[name === "AUTH0_BASE_URL" ? "baseUrl" : "issuerBaseUrl"]);
      if (value.protocol !== "https:") throw new Error(`${name} must use HTTPS in production`);
    }
    if (!config.roleClaim.startsWith("https://")) throw new Error("AUTH0_ROLE_CLAIM must be a namespaced HTTPS claim");
  }
  return config;
}

function patientFromRow(row) {
  return {
    id: row.id,
    mrn: `MRN-${String(row.mrn).padStart(6, "0")}`,
    name: row.name,
    age: row.age,
    gender: row.gender,
    bloodType: row.blood_type,
    phone: row.phone,
    email: row.email,
    diagnosis: row.diagnosis,
    status: row.status,
    room: row.room,
    doctor: row.doctor,
    admitted: row.admitted instanceof Date ? row.admitted.toISOString().slice(0, 10) : row.admitted,
    allergies: row.allergies,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function validatePatient(input, { partial = false } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Request body must be an object");
  }
  const unknown = Object.keys(input).filter((key) => !(key in fields));
  if (unknown.length) throw new Error(`Unknown field: ${unknown[0]}`);
  const patient = {};
  for (const [key, column] of Object.entries(fields)) {
    if (input[key] !== undefined) patient[key] = input[key];
  }
  if (!partial && (!patient.name || typeof patient.name !== "string" || !patient.name.trim())) {
    throw new Error("Patient name is required");
  }
  if (!partial && !genders.has(patient.gender)) throw new Error("A valid gender is required");
  if (partial && Object.keys(patient).length === 0) throw new Error("At least one patient field is required");

  for (const key of ["name", "gender", "bloodType", "phone", "email", "diagnosis", "status", "room", "doctor", "admitted", "allergies"]) {
    if (patient[key] === undefined) continue;
    if (patient[key] === null) {
      if (key === "name" || key === "gender" || key === "status") throw new Error(`${key} cannot be empty`);
      patient[key] = null;
      continue;
    }
    if (typeof patient[key] !== "string") throw new Error(`${key} must be a string`);
    patient[key] = patient[key].trim();
    if (!patient[key] && !["name", "gender", "status"].includes(key)) {
      patient[key] = null;
      continue;
    }
    const maxLength = key === "diagnosis" || key === "allergies" ? 2000 : 255;
    if (patient[key].length > maxLength) throw new Error(`${key} exceeds ${maxLength} characters`);
  }
  if (patient.name !== undefined && !patient.name) throw new Error("Patient name cannot be empty");
  if (patient.gender !== undefined && !genders.has(patient.gender)) throw new Error("Invalid gender");
  if (patient.bloodType && !bloodTypes.has(patient.bloodType)) throw new Error("Invalid blood type");
  if (patient.status !== undefined && !statuses.has(patient.status)) throw new Error("Invalid patient status");
  if (patient.age !== undefined && patient.age !== null) {
    if (!Number.isInteger(patient.age) || patient.age < 0 || patient.age > 130) {
      throw new Error("Age must be an integer between 0 and 130");
    }
  }
  if (patient.admitted) {
    const date = new Date(`${patient.admitted}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(patient.admitted) || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== patient.admitted) {
      throw new Error("Admission date must be a valid YYYY-MM-DD date");
    }
  }
  if (patient.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patient.email)) {
    throw new Error("Email address is invalid");
  }
  return patient;
}

function actorRoles(req, roleClaim) {
  const roles = req.oidc?.user?.[roleClaim];
  return Array.isArray(roles) ? roles : [];
}

function requireRoles(roleClaim, allowed) {
  return (req, res, next) => {
    if (!req.oidc?.isAuthenticated?.()) return res.status(401).json({ error: "Authentication required" });
    if (!actorRoles(req, roleClaim).some((role) => allowed.includes(role))) {
      return res.status(403).json({ error: "Insufficient permissions" });
    }
    next();
  };
}

function requireSameOrigin(req, res, next) {
  if (req.get("origin") !== req.app.locals.publicOrigin) {
    return res.status(403).json({ error: "Request origin is not allowed" });
  }
  next();
}

async function audit(client, req, action, resourceId = null, metadata = {}) {
  await client.query(
    `INSERT INTO audit_events (actor_sub, action, resource_id, request_id, metadata)
     VALUES ($1, $2, $3, $4, $5)`,
    [req.oidc.user.sub, action, resourceId, req.id, metadata]
  );
}

async function inTransaction(pool, callback) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export function createApp({ pool, authMiddleware, config }) {
  if (!pool) throw new Error("A PostgreSQL pool is required");
  if (!authMiddleware) throw new Error("An Auth0 middleware is required");
  const app = express();
  app.disable("x-powered-by");
  if (config.nodeEnv === "production") app.set("trust proxy", 1);
  app.locals.publicOrigin = new URL(config.baseUrl).origin;
  app.use((req, res, next) => {
    req.id = crypto.randomUUID();
    res.setHeader("X-Request-Id", req.id);
    next();
  });
  app.use(helmet());
  app.use(express.json({ limit: "32kb", strict: true }));
  app.use(rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  }));
  app.get("/healthz", (_req, res) => res.status(200).json({ status: "ok" }));
  app.get("/readyz", async (_req, res) => {
    try {
      await pool.query("SELECT 1 FROM patients LIMIT 1");
      res.status(200).json({ status: "ready" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });

  app.use(authMiddleware);
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, private");
    next();
  });
  app.get(["/", "/index.html"], (req, res) => {
    if (!req.oidc?.isAuthenticated?.()) return res.redirect("/login");
    res.sendFile(path.join(publicDir, "index.html"));
  });
  app.get("/favicon.ico", (_req, res) => res.status(204).end());
  app.use(express.static(publicDir, { index: false, maxAge: config.nodeEnv === "production" ? "1h" : 0 }));

  app.get("/api/session", (req, res) => {
    if (!req.oidc?.isAuthenticated?.()) return res.status(401).json({ error: "Authentication required" });
    const user = req.oidc.user;
    res.json({
      name: user.name || user.nickname || user.email || "Care team member",
      roles: actorRoles(req, config.roleClaim),
      timeZone: config.timeZone,
    });
  });

  const canRead = requireRoles(config.roleClaim, ["admin", "clinician", "nurse"]);
  const canWrite = requireRoles(config.roleClaim, ["admin", "clinician"]);

  mountClinicalRoutes(app, { pool, config, inTransaction, audit });

  app.get("/api/dashboard", canRead, async (req, res) => {
    const [summary, recent, todayAppointments, todayAppointmentCount] = await Promise.all([
      pool.query(`
        SELECT count(*)::int AS total,
          count(*) FILTER (WHERE status <> 'Discharged')::int AS admissions,
          count(*) FILTER (WHERE status = 'Critical')::int AS critical
        FROM patients
      `),
      pool.query("SELECT * FROM patients ORDER BY created_at DESC LIMIT 5"),
      pool.query(
        `SELECT a.*, p.name AS patient_name, p.mrn AS patient_mrn, s.display_name AS clinician_name
         FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN staff s ON s.id = a.clinician_id
         WHERE a.starts_at >= ((now() AT TIME ZONE $1)::date::timestamp AT TIME ZONE $1)
           AND a.starts_at < (((now() AT TIME ZONE $1)::date + 1)::timestamp AT TIME ZONE $1)
           AND a.status <> 'Cancelled'
         ORDER BY a.starts_at LIMIT 5`,
        [config.timeZone]
      ),
      pool.query(
        `SELECT count(*)::int AS count FROM appointments
         WHERE starts_at >= ((now() AT TIME ZONE $1)::date::timestamp AT TIME ZONE $1)
           AND starts_at < (((now() AT TIME ZONE $1)::date + 1)::timestamp AT TIME ZONE $1)
           AND status IN ('Scheduled', 'Checked-in')`,
        [config.timeZone]
      ),
    ]);
    await inTransaction(pool, (client) => audit(client, req, "view_dashboard", null, {
      patientCount: recent.rowCount,
      appointmentCount: todayAppointments.rowCount,
    }));
    res.json({
      ...summary.rows[0],
      recent: recent.rows.map(patientFromRow),
      appointmentsToday: todayAppointmentCount.rows[0].count,
      todayAppointments: todayAppointments.rows.map((row) => ({
        id: row.id,
        patientName: row.patient_name,
        clinicianName: row.clinician_name,
        startsAt: row.starts_at,
        status: row.status,
      })),
    });
  });

  app.get("/api/patients", canRead, async (req, res) => {
    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.pageSize || 25);
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const status = req.query.status;
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      return res.status(400).json({ error: "Invalid pagination values" });
    }
    if (search.length > 100) return res.status(400).json({ error: "Search query is too long" });
    if (status !== undefined && status !== "All" && !statuses.has(status)) {
      return res.status(400).json({ error: "Invalid patient status filter" });
    }

    const conditions = [];
    const values = [];
    if (status && status !== "All") {
      values.push(status);
      conditions.push(`status = $${values.length}`);
    }
    if (search) {
      values.push(`%${search.replace(/[\\%_]/g, "\\$&")}%`);
      conditions.push(`(name ILIKE $${values.length} ESCAPE '\\' OR diagnosis ILIKE $${values.length} ESCAPE '\\' OR doctor ILIKE $${values.length} ESCAPE '\\' OR room ILIKE $${values.length} ESCAPE '\\' OR ('MRN-' || lpad(mrn::text, 6, '0')) ILIKE $${values.length} ESCAPE '\\')`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const countResult = await pool.query(`SELECT count(*)::int AS total FROM patients ${where}`, values);
    values.push(pageSize, (page - 1) * pageSize);
    const rows = await pool.query(
      `SELECT * FROM patients ${where} ORDER BY created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    await inTransaction(pool, (client) => audit(client, req, "list_patients", null, { resultCount: rows.rowCount }));
    res.json({
      data: rows.rows.map(patientFromRow),
      pagination: { page, pageSize, total: countResult.rows[0].total },
    });
  });

  app.get("/api/patients/:id", canRead, async (req, res) => {
    if (!validUuid(req.params.id)) return res.status(404).json({ error: "Patient not found" });
    const result = await pool.query("SELECT * FROM patients WHERE id = $1", [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: "Patient not found" });
    await inTransaction(pool, (client) => audit(client, req, "read_patient", req.params.id));
    res.json(patientFromRow(result.rows[0]));
  });

  app.post("/api/patients", requireSameOrigin, canWrite, async (req, res) => {
    let patient;
    try {
      patient = validatePatient(req.body);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const columns = Object.keys(patient).map((key) => fields[key]);
    const values = Object.values(patient);
    const placeholders = values.map((_, index) => `$${index + 1}`);
    const result = await inTransaction(pool, async (client) => {
      const created = await client.query(
        `INSERT INTO patients (${columns.join(", ")}) VALUES (${placeholders.join(", ")}) RETURNING *`,
        values
      );
      await audit(client, req, "create_patient", created.rows[0].id);
      return created.rows[0];
    });
    res.status(201).json(patientFromRow(result));
  });

  app.patch("/api/patients/:id", requireSameOrigin, canWrite, async (req, res) => {
    if (!validUuid(req.params.id)) return res.status(404).json({ error: "Patient not found" });
    let updates;
    try {
      updates = validatePatient(req.body, { partial: true });
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const keys = Object.keys(updates);
    const values = Object.values(updates);
    const assignments = keys.map((key, index) => `${fields[key]} = $${index + 1}`);
    values.push(req.params.id);
    const result = await inTransaction(pool, async (client) => {
      const updated = await client.query(
        `UPDATE patients SET ${assignments.join(", ")}, updated_at = now() WHERE id = $${values.length} RETURNING *`,
        values
      );
      if (!updated.rowCount) return null;
      await audit(client, req, "update_patient", req.params.id, { fields: keys });
      return updated.rows[0];
    });
    if (!result) return res.status(404).json({ error: "Patient not found" });
    res.json(patientFromRow(result));
  });

  app.use("/api", (_req, res) => res.status(404).json({ error: "API endpoint not found" }));
  app.use((error, req, res, _next) => {
    if (res.headersSent) return;
    if (error.type === "entity.parse.failed" || error.type === "entity.too.large") {
      return res.status(error.type === "entity.too.large" ? 413 : 400).json({ error: "Invalid request body" });
    }
    console.error(JSON.stringify({ level: "error", requestId: req.id, message: "Request failed" }));
    res.status(500).json({ error: "Internal server error", requestId: req.id });
  });
  return app;
}

export async function start() {
  const config = loadConfig();
  const poolMax = Number(process.env.DB_POOL_MAX || 5);
  if (!Number.isInteger(poolMax) || poolMax < 1 || poolMax > 50) {
    throw new Error("DB_POOL_MAX must be an integer between 1 and 50");
  }
  const pool = new Pool({
    connectionString: config.databaseUrl,
    ssl: config.nodeEnv === "production" ? { rejectUnauthorized: true } : undefined,
    max: poolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
    application_name: "careflow",
  });
  await pool.query("SELECT 1 FROM patients LIMIT 1");
  const app = createApp({
    pool,
    config,
    authMiddleware: auth({
      authRequired: false,
      auth0Logout: true,
      baseURL: config.baseUrl,
      issuerBaseURL: config.issuerBaseUrl,
      clientID: config.clientId,
      clientSecret: config.clientSecret,
      secret: config.sessionSecret,
      authorizationParams: {
        audience: config.audience,
        scope: "openid profile email",
      },
      session: {
        rolling: true,
        rollingDuration: 30 * 60,
        absoluteDuration: 8 * 60 * 60,
        signSessionStoreCookie: true,
        requireSignedSessionStoreCookie: true,
        cookie: {
          httpOnly: true,
          secure: config.nodeEnv === "production",
          sameSite: "Lax",
          path: "/",
        },
      },
    }),
  });
  const server = app.listen(config.port, "0.0.0.0", () => {
    console.log(JSON.stringify({ level: "info", message: "CareFlow listening", port: config.port }));
  });
  const shutdown = async (signal) => {
    console.log(JSON.stringify({ level: "info", message: "Graceful shutdown", signal }));
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
  return { server, pool };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  start().catch((error) => {
    console.error(JSON.stringify({ level: "fatal", message: error.message }));
    process.exitCode = 1;
  });
}
