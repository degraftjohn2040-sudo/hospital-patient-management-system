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
  await pool.query("TRUNCATE appointments, audit_events, patients, staff RESTART IDENTITY");
  const config = {
    nodeEnv: "test",
    baseUrl: "http://localhost:3000",
    timeZone: "UTC",
    roleClaim: "https://careflow.example.com/roles",
  };
  const app = createApp({
    pool,
    config,
    authMiddleware: (req, _res, next) => {
      req.oidc = {
        isAuthenticated: () => true,
        user: { sub: "auth0|integration", name: "Integration User", [config.roleClaim]: ["admin"] },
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

    const staffResponse = await fetch(`${baseUrl}/api/staff`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({
        name: "Morgan Lee",
        email: "morgan.lee@example.test",
        title: "Physician",
        department: "Internal Medicine",
        appointmentProvider: true,
      }),
    });
    assert.equal(staffResponse.status, 201);
    const staff = await staffResponse.json();
    const staffList = await fetch(`${baseUrl}/api/staff?active=all`);
    assert.equal((await staffList.json()).pagination.total, 1);
    assert.equal((await (await fetch(`${baseUrl}/api/providers`)).json()).data.length, 1);
    const patientOptions = await fetch(`${baseUrl}/api/patient-options?search=Integration`);
    assert.equal((await patientOptions.json()).data[0].id, created.id);

    const startsAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const appointmentResponse = await fetch(`${baseUrl}/api/appointments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({
        patientId: created.id,
        clinicianId: staff.id,
        startsAt,
        durationMinutes: 30,
        visitType: "Follow-up",
      }),
    });
    assert.equal(appointmentResponse.status, 201);
    const appointment = await appointmentResponse.json();
    assert.equal(appointment.patientName, "Integration Patient");
    const appointmentList = await fetch(
      `${baseUrl}/api/appointments?from=${startsAt.slice(0, 10)}&to=${startsAt.slice(0, 10)}&search=Integration`
    );
    assert.equal((await appointmentList.json()).pagination.total, 1);

    const conflict = await fetch(`${baseUrl}/api/appointments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({
        patientId: created.id,
        clinicianId: staff.id,
        startsAt,
        durationMinutes: 30,
      }),
    });
    assert.equal(conflict.status, 409);

    const checkedIn = await fetch(`${baseUrl}/api/appointments/${appointment.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({ status: "Checked-in" }),
    });
    assert.equal(checkedIn.status, 200);
    const completed = await fetch(`${baseUrl}/api/appointments/${appointment.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({ status: "Completed" }),
    });
    assert.equal(completed.status, 200);
    const terminalReschedule = await fetch(`${baseUrl}/api/appointments/${appointment.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({ startsAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString() }),
    });
    assert.equal(terminalReschedule.status, 409);

    const reportDay = startsAt.slice(0, 10);
    const report = await fetch(`${baseUrl}/api/reports/summary?from=${reportDay}&to=${reportDay}`);
    assert.equal(report.status, 200);
    assert.equal((await report.json()).appointments.Completed, 1);
    const exportResponse = await fetch(`${baseUrl}/api/reports/export?from=${reportDay}&to=${reportDay}`);
    assert.equal(exportResponse.status, 200);
    assert.match(await exportResponse.text(), /"Admission date","Patient status","Count"/);

    const audit = await pool.query("SELECT action, metadata FROM audit_events ORDER BY id");
    assert.ok(audit.rows.some((row) => row.action === "create_patient"));
    assert.ok(audit.rows.some((row) => row.action === "lookup_patient_options"));
    assert.ok(audit.rows.some((row) => row.action === "create_appointment"));
    assert.ok(audit.rows.some((row) => row.action === "view_report"));
    assert.ok(audit.rows.every((row) => !JSON.stringify(row.metadata).includes("Synthetic integration record")));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await pool.query("TRUNCATE appointments, audit_events, patients, staff RESTART IDENTITY");
    await pool.end();
  }
});
