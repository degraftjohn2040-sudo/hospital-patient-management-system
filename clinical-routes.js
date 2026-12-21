import { validUuid } from "./validation.js";

const staffRoles = ["admin", "clinician", "nurse"];
const appointmentStatuses = new Set(["Scheduled", "Checked-in", "Completed", "Cancelled"]);
const visitTypes = new Set(["General visit", "Follow-up", "Consultation", "Procedure", "Imaging", "Lab"]);
const reportStatuses = ["Stable", "Observation", "Critical", "Discharged"];

function requireRoles(roleClaim, allowed) {
  return (req, res, next) => {
    if (!req.oidc?.isAuthenticated?.()) return res.status(401).json({ error: "Authentication required" });
    const roles = req.oidc.user?.[roleClaim];
    if (!Array.isArray(roles) || !roles.some((role) => allowed.includes(role))) {
      return res.status(403).json({ error: "Insufficient permissions" });
    }
    next();
  };
}

function staffFromRow(row) {
  return {
    id: row.id,
    name: row.display_name,
    email: row.email,
    title: row.title,
    department: row.department,
    appointmentProvider: row.appointment_provider,
    active: row.active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function appointmentFromRow(row) {
  return {
    id: row.id,
    patientId: row.patient_id,
    patientName: row.patient_name,
    patientMrn: `MRN-${String(row.patient_mrn).padStart(6, "0")}`,
    clinicianId: row.clinician_id,
    clinicianName: row.clinician_name,
    startsAt: row.starts_at,
    durationMinutes: row.duration_minutes,
    status: row.status,
    visitType: row.visit_type,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function validateStaff(input, { partial = false } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Request body must be an object");
  const allowed = ["name", "email", "title", "department", "appointmentProvider", "active"];
  const unknown = Object.keys(input).filter((key) => !allowed.includes(key));
  if (unknown.length) throw new Error(`Unknown field: ${unknown[0]}`);
  const staff = {};
  for (const key of allowed) if (input[key] !== undefined) staff[key] = input[key];
  if (!partial && ["name", "email", "title", "department"].some((key) => !staff[key])) {
    throw new Error("Name, email, title, and department are required");
  }
  if (partial && Object.keys(staff).length === 0) throw new Error("At least one staff field is required");
  for (const key of ["name", "email", "title", "department"]) {
    if (staff[key] === undefined) continue;
    if (typeof staff[key] !== "string" || !staff[key].trim()) throw new Error(`${key} must be a non-empty string`);
    staff[key] = staff[key].trim();
    const maxLength = key === "email" ? 255 : key === "name" ? 255 : 120;
    if (staff[key].length > maxLength) throw new Error(`${key} exceeds ${maxLength} characters`);
  }
  if (staff.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(staff.email)) throw new Error("Email address is invalid");
  if (staff.appointmentProvider !== undefined && typeof staff.appointmentProvider !== "boolean") {
    throw new Error("appointmentProvider must be a boolean");
  }
  if (staff.active !== undefined && typeof staff.active !== "boolean") throw new Error("active must be a boolean");
  return staff;
}

function validateAppointment(input, { partial = false } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Request body must be an object");
  const allowed = ["patientId", "clinicianId", "startsAt", "durationMinutes", "status", "visitType"];
  const unknown = Object.keys(input).filter((key) => !allowed.includes(key));
  if (unknown.length) throw new Error(`Unknown field: ${unknown[0]}`);
  const appointment = {};
  for (const key of allowed) if (input[key] !== undefined) appointment[key] = input[key];
  if (!partial && ["patientId", "clinicianId", "startsAt"].some((key) => !appointment[key])) {
    throw new Error("Patient, clinician, and appointment time are required");
  }
  if (partial && Object.keys(appointment).length === 0) throw new Error("At least one appointment field is required");
  for (const key of ["patientId", "clinicianId"]) {
    if (appointment[key] !== undefined && !validUuid(appointment[key])) throw new Error(`${key} must be a valid ID`);
  }
  if (appointment.startsAt !== undefined) {
    if (typeof appointment.startsAt !== "string" || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(appointment.startsAt)) {
      throw new Error("Appointment time must include a timezone");
    }
    const date = new Date(appointment.startsAt);
    if (Number.isNaN(date.valueOf())) throw new Error("Appointment time is invalid");
    appointment.startsAt = date.toISOString();
  }
  if (appointment.durationMinutes !== undefined &&
      (!Number.isInteger(appointment.durationMinutes) || appointment.durationMinutes < 5 ||
       appointment.durationMinutes > 240 || appointment.durationMinutes % 5 !== 0)) {
    throw new Error("Duration must be a 5-minute increment between 5 and 240 minutes");
  }
  if (appointment.status !== undefined && !appointmentStatuses.has(appointment.status)) {
    throw new Error("Invalid appointment status");
  }
  if (appointment.visitType !== undefined && !visitTypes.has(appointment.visitType)) {
    throw new Error("Invalid visit type");
  }
  return appointment;
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function getReportRange(query) {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const from = query.from || new Date(now.valueOf() - 29 * 86_400_000).toISOString().slice(0, 10);
  const to = query.to || today;
  if (!validDate(from) || !validDate(to) || from > to) throw new Error("Provide a valid date range using YYYY-MM-DD");
  if (new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`) > 365 * 86_400_000) {
    throw new Error("Report date range cannot exceed 366 days");
  }
  return { from, to };
}

function csvCell(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

export function mountClinicalRoutes(app, { pool, config, inTransaction, audit }) {
  const canRead = requireRoles(config.roleClaim, staffRoles);
  const canManageStaff = requireRoles(config.roleClaim, ["admin"]);
  const canSchedule = requireRoles(config.roleClaim, staffRoles);
  const canReport = requireRoles(config.roleClaim, ["admin", "clinician"]);
  const sameOrigin = (req, res, next) => {
    if (req.get("origin") !== req.app.locals.publicOrigin) {
      return res.status(403).json({ error: "Request origin is not allowed" });
    }
    next();
  };

  app.get("/api/patient-options", canRead, async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    if (search.length > 100) return res.status(400).json({ error: "Search query is too long" });
    const values = [];
    let where = "";
    if (search) {
      values.push(`%${search.replace(/[\\%_]/g, "\\$&")}%`);
      where = `WHERE name ILIKE $1 ESCAPE '\\' OR ('MRN-' || lpad(mrn::text, 6, '0')) ILIKE $1 ESCAPE '\\'`;
    }
    values.push(50);
    const result = await pool.query(
      `SELECT id, name, mrn FROM patients ${where} ORDER BY created_at DESC LIMIT $${values.length}`,
      values
    );
    await inTransaction(pool, (client) => audit(client, req, "lookup_patient_options", null, {
      resultCount: result.rowCount,
      searchUsed: Boolean(search),
    }));
    res.json({
      data: result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        mrn: `MRN-${String(row.mrn).padStart(6, "0")}`,
      })),
    });
  });

  app.get("/api/providers", canRead, async (_req, res) => {
    const result = await pool.query(
      `SELECT id, display_name AS name, title, department FROM staff
       WHERE active = true AND appointment_provider = true ORDER BY display_name`
    );
    res.json({ data: result.rows });
  });

  app.get("/api/staff", canRead, async (req, res) => {
    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.pageSize || 50);
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const active = req.query.active === undefined ? "true" : req.query.active;
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      return res.status(400).json({ error: "Invalid pagination values" });
    }
    if (!["true", "false", "all"].includes(active)) return res.status(400).json({ error: "Invalid active filter" });
    if (search.length > 100) return res.status(400).json({ error: "Search query is too long" });
    const conditions = [];
    const values = [];
    if (active !== "all") {
      values.push(active === "true");
      conditions.push(`active = $${values.length}`);
    }
    if (search) {
      values.push(`%${search.replace(/[\\%_]/g, "\\$&")}%`);
      conditions.push(`(display_name ILIKE $${values.length} ESCAPE '\\' OR email ILIKE $${values.length} ESCAPE '\\' OR title ILIKE $${values.length} ESCAPE '\\' OR department ILIKE $${values.length} ESCAPE '\\')`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const count = await pool.query(`SELECT count(*)::int AS total FROM staff ${where}`, values);
    const stats = await pool.query(
      "SELECT count(*)::int AS total, count(*) FILTER (WHERE active)::int AS active FROM staff"
    );
    values.push(pageSize, (page - 1) * pageSize);
    const result = await pool.query(
      `SELECT * FROM staff ${where} ORDER BY active DESC, display_name LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    await inTransaction(pool, (client) => audit(client, req, "list_staff", null, { resultCount: result.rowCount }));
    res.json({
      data: result.rows.map(staffFromRow),
      pagination: { page, pageSize, total: count.rows[0].total },
      stats: stats.rows[0],
    });
  });

  app.post("/api/staff", sameOrigin, canManageStaff, async (req, res) => {
    let staff;
    try {
      staff = validateStaff(req.body);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    try {
      const result = await inTransaction(pool, async (client) => {
        const inserted = await client.query(
          `INSERT INTO staff (display_name, email, title, department, appointment_provider)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [staff.name, staff.email, staff.title, staff.department, staff.appointmentProvider || false]
        );
        await audit(client, req, "create_staff", inserted.rows[0].id);
        return inserted.rows[0];
      });
      res.status(201).json(staffFromRow(result));
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({ error: "A staff profile with this email already exists" });
      throw error;
    }
  });

  app.patch("/api/staff/:id", sameOrigin, canManageStaff, async (req, res) => {
    if (!validUuid(req.params.id)) return res.status(404).json({ error: "Staff member not found" });
    let updates;
    try {
      updates = validateStaff(req.body, { partial: true });
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const columns = {
      name: "display_name",
      email: "email",
      title: "title",
      department: "department",
      appointmentProvider: "appointment_provider",
      active: "active",
    };
    const keys = Object.keys(updates);
    const values = keys.map((key) => updates[key]);
    values.push(req.params.id);
    try {
      const result = await inTransaction(pool, async (client) => {
        const updated = await client.query(
          `UPDATE staff SET ${keys.map((key, index) => `${columns[key]} = $${index + 1}`).join(", ")}, updated_at = now() WHERE id = $${values.length} RETURNING *`,
          values
        );
        if (!updated.rowCount) return null;
        await audit(client, req, "update_staff", req.params.id, { fields: keys });
        return updated.rows[0];
      });
      if (!result) return res.status(404).json({ error: "Staff member not found" });
      res.json(staffFromRow(result));
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({ error: "A staff profile with this email already exists" });
      throw error;
    }
  });

  app.get("/api/appointments", canRead, async (req, res) => {
    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.pageSize || 50);
    const status = req.query.status;
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      return res.status(400).json({ error: "Invalid pagination values" });
    }
    if (status && status !== "All" && !appointmentStatuses.has(status)) {
      return res.status(400).json({ error: "Invalid appointment status filter" });
    }
    if (search.length > 100) return res.status(400).json({ error: "Search query is too long" });
    let range;
    try {
      range = getReportRange(req.query);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const conditions = [
      "a.starts_at >= ($1::date::timestamp AT TIME ZONE $3)",
      "a.starts_at < (($2::date + 1)::timestamp AT TIME ZONE $3)",
    ];
    const values = [range.from, range.to, config.timeZone];
    if (status && status !== "All") {
      values.push(status);
      conditions.push(`a.status = $${values.length}`);
    }
    if (search) {
      values.push(`%${search.replace(/[\\%_]/g, "\\$&")}%`);
      conditions.push(`(p.name ILIKE $${values.length} ESCAPE '\\' OR s.display_name ILIKE $${values.length} ESCAPE '\\' OR a.visit_type ILIKE $${values.length} ESCAPE '\\' OR ('MRN-' || lpad(p.mrn::text, 6, '0')) ILIKE $${values.length} ESCAPE '\\')`);
    }
    const where = `WHERE ${conditions.join(" AND ")}`;
    const joins = `
      FROM appointments a
      JOIN patients p ON p.id = a.patient_id
      JOIN staff s ON s.id = a.clinician_id
      ${where}
    `;
    const count = await pool.query(`SELECT count(*)::int AS total ${joins}`, values);
    values.push(pageSize, (page - 1) * pageSize);
    const result = await pool.query(
      `SELECT a.*, p.name AS patient_name, p.mrn AS patient_mrn, s.display_name AS clinician_name
       ${joins} ORDER BY CASE WHEN a.starts_at >= now() THEN 0 ELSE 1 END, a.starts_at ASC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    await inTransaction(pool, (client) => audit(client, req, "list_appointments", null, { resultCount: result.rowCount }));
    res.json({
      data: result.rows.map(appointmentFromRow),
      pagination: { page, pageSize, total: count.rows[0].total },
      range,
    });
  });

  app.post("/api/appointments", sameOrigin, canSchedule, async (req, res) => {
    let appointment;
    try {
      appointment = validateAppointment(req.body);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    if (!appointment.durationMinutes) appointment.durationMinutes = 30;
    if (!appointment.visitType) appointment.visitType = "General visit";
    if (new Date(appointment.startsAt) <= new Date()) {
      return res.status(400).json({ error: "New appointments must be scheduled in the future" });
    }
    const result = await inTransaction(pool, async (client) => {
      const clinician = await client.query(
        "SELECT active, appointment_provider FROM staff WHERE id = $1",
        [appointment.clinicianId]
      );
      if (!clinician.rowCount || !clinician.rows[0].active || !clinician.rows[0].appointment_provider) {
        return { error: "clinician" };
      }
      const patient = await client.query("SELECT id FROM patients WHERE id = $1", [appointment.patientId]);
      if (!patient.rowCount) return { error: "patient" };
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [appointment.clinicianId]);
      const conflict = await client.query(
        `SELECT id FROM appointments
         WHERE clinician_id = $1 AND status IN ('Scheduled', 'Checked-in')
           AND starts_at < $2::timestamptz + ($3 * interval '1 minute')
           AND starts_at + (duration_minutes * interval '1 minute') > $2::timestamptz
         LIMIT 1`,
        [appointment.clinicianId, appointment.startsAt, appointment.durationMinutes]
      );
      if (conflict.rowCount) return { error: "conflict" };
      const inserted = await client.query(
        `INSERT INTO appointments (patient_id, clinician_id, starts_at, duration_minutes, status, visit_type, created_by)
         VALUES ($1, $2, $3, $4, 'Scheduled', $5, $6) RETURNING id`,
        [appointment.patientId, appointment.clinicianId, appointment.startsAt, appointment.durationMinutes, appointment.visitType, req.oidc.user.sub]
      );
      await audit(client, req, "create_appointment", inserted.rows[0].id, { startsAt: appointment.startsAt });
      const full = await client.query(
        `SELECT a.*, p.name AS patient_name, p.mrn AS patient_mrn, s.display_name AS clinician_name
         FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN staff s ON s.id = a.clinician_id
         WHERE a.id = $1`,
        [inserted.rows[0].id]
      );
      return { data: full.rows[0] };
    });
    if (result.error === "clinician") return res.status(400).json({ error: "Select an active clinician" });
    if (result.error === "patient") return res.status(400).json({ error: "Select an existing patient" });
    if (result.error === "conflict") return res.status(409).json({ error: "This clinician already has an appointment during that time" });
    res.status(201).json(appointmentFromRow(result.data));
  });

  app.patch("/api/appointments/:id", sameOrigin, canSchedule, async (req, res) => {
    if (!validUuid(req.params.id)) return res.status(404).json({ error: "Appointment not found" });
    let updates;
    try {
      updates = validateAppointment(req.body, { partial: true });
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const result = await inTransaction(pool, async (client) => {
      const current = await client.query("SELECT * FROM appointments WHERE id = $1 FOR UPDATE", [req.params.id]);
      if (!current.rowCount) return { error: "not-found" };
      const previous = current.rows[0];
      if (["Completed", "Cancelled"].includes(previous.status) &&
          Object.keys(updates).some((key) => key !== "status")) {
        return { error: "terminal" };
      }
      const next = {
        patientId: updates.patientId ?? previous.patient_id,
        clinicianId: updates.clinicianId ?? previous.clinician_id,
        startsAt: updates.startsAt ?? previous.starts_at,
        durationMinutes: updates.durationMinutes ?? previous.duration_minutes,
        status: updates.status ?? previous.status,
        visitType: updates.visitType ?? previous.visit_type,
      };
      if (updates.startsAt && new Date(updates.startsAt) <= new Date()) {
        return { error: "past-time" };
      }
      const transitions = {
        Scheduled: ["Checked-in", "Cancelled"],
        "Checked-in": ["Completed", "Cancelled"],
        Completed: [],
        Cancelled: [],
      };
      if (next.status !== previous.status && !transitions[previous.status].includes(next.status)) {
        return { error: "transition" };
      }
      const clinicianIds = [...new Set([previous.clinician_id, next.clinicianId])].sort();
      for (const clinicianId of clinicianIds) {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [clinicianId]);
      }
      if (next.status === "Scheduled" || next.status === "Checked-in") {
        const clinician = await client.query(
          "SELECT active, appointment_provider FROM staff WHERE id = $1",
          [next.clinicianId]
        );
        if (!clinician.rowCount || !clinician.rows[0].active || !clinician.rows[0].appointment_provider) {
          return { error: "clinician" };
        }
        if (next.patientId !== previous.patient_id) {
          const patient = await client.query("SELECT id FROM patients WHERE id = $1", [next.patientId]);
          if (!patient.rowCount) return { error: "patient" };
        }
      }
      if (next.status === "Scheduled" || next.status === "Checked-in") {
        const conflict = await client.query(
          `SELECT id FROM appointments
           WHERE clinician_id = $1 AND id <> $2 AND status IN ('Scheduled', 'Checked-in')
             AND starts_at < $3::timestamptz + ($4 * interval '1 minute')
             AND starts_at + (duration_minutes * interval '1 minute') > $3::timestamptz
           LIMIT 1`,
          [next.clinicianId, req.params.id, next.startsAt, next.durationMinutes]
        );
        if (conflict.rowCount) return { error: "conflict" };
      }
      const columns = {
        patientId: "patient_id",
        clinicianId: "clinician_id",
        startsAt: "starts_at",
        durationMinutes: "duration_minutes",
        status: "status",
        visitType: "visit_type",
      };
      const keys = Object.keys(updates);
      const values = keys.map((key) => updates[key]);
      values.push(req.params.id);
      const updated = await client.query(
        `UPDATE appointments SET ${keys.map((key, index) => `${columns[key]} = $${index + 1}`).join(", ")}, updated_at = now()
         WHERE id = $${values.length} RETURNING id`,
        values
      );
      await audit(client, req, "update_appointment", req.params.id, { fields: keys });
      const full = await client.query(
        `SELECT a.*, p.name AS patient_name, p.mrn AS patient_mrn, s.display_name AS clinician_name
         FROM appointments a JOIN patients p ON p.id = a.patient_id JOIN staff s ON s.id = a.clinician_id
         WHERE a.id = $1`,
        [updated.rows[0].id]
      );
      return { data: full.rows[0] };
    });
    if (result.error === "not-found") return res.status(404).json({ error: "Appointment not found" });
    if (result.error === "clinician") return res.status(400).json({ error: "Select an active clinician" });
    if (result.error === "patient") return res.status(400).json({ error: "Select an existing patient" });
    if (result.error === "past-time") return res.status(400).json({ error: "Rescheduled appointments must be in the future" });
    if (result.error === "conflict") return res.status(409).json({ error: "This clinician already has an appointment during that time" });
    if (result.error === "transition") return res.status(409).json({ error: "This appointment status transition is not allowed" });
    if (result.error === "terminal") return res.status(409).json({ error: "Completed or cancelled appointments cannot be rescheduled" });
    res.json(appointmentFromRow(result.data));
  });

  app.get("/api/reports/summary", canReport, async (req, res) => {
    let range;
    try {
      range = getReportRange(req.query);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const [patients, admissions, appointments] = await Promise.all([
      pool.query(
        `SELECT status, count(*)::int AS count FROM patients GROUP BY status ORDER BY status`
      ),
      pool.query(
        `SELECT admitted::text AS day, count(*)::int AS count
         FROM patients WHERE admitted >= $1::date AND admitted < ($2::date + interval '1 day')
         GROUP BY admitted ORDER BY admitted`,
        [range.from, range.to]
      ),
      pool.query(
        `SELECT status, count(*)::int AS count FROM appointments
         WHERE starts_at >= ($1::date::timestamp AT TIME ZONE $3)
           AND starts_at < (($2::date + 1)::timestamp AT TIME ZONE $3)
         GROUP BY status ORDER BY status`,
        [range.from, range.to, config.timeZone]
      ),
    ]);
    const patientStatusCounts = Object.fromEntries(reportStatuses.map((status) => [status, 0]));
    for (const row of patients.rows) patientStatusCounts[row.status] = row.count;
    const appointmentStatusCounts = Object.fromEntries([...appointmentStatuses].map((status) => [status, 0]));
    for (const row of appointments.rows) appointmentStatusCounts[row.status] = row.count;
    await inTransaction(pool, (client) => audit(client, req, "view_report", null, { from: range.from, to: range.to }));
    res.json({ range, patients: patientStatusCounts, admissionsByDay: admissions.rows, appointments: appointmentStatusCounts });
  });

  app.get("/api/reports/export", canReport, async (req, res) => {
    let range;
    try {
      range = getReportRange(req.query);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const result = await pool.query(
      `SELECT admitted::text AS day, status, count(*)::int AS count
       FROM patients WHERE admitted >= $1::date AND admitted < ($2::date + interval '1 day')
       GROUP BY admitted, status ORDER BY admitted, status`,
      [range.from, range.to]
    );
    await inTransaction(pool, (client) => audit(client, req, "export_report", null, { from: range.from, to: range.to }));
    const csv = [
      ["Admission date", "Patient status", "Count"].map(csvCell).join(","),
      ...result.rows.map((row) => [row.day, row.status, row.count].map(csvCell).join(",")),
    ].join("\r\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="careflow-report-${range.from}-to-${range.to}.csv"`);
    res.send(csv);
  });
}
