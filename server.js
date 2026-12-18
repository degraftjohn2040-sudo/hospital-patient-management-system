import http from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "public");
const dataDir = path.join(__dirname, "data");
const dataFile = path.join(dataDir, "patients.json");
const port = Number(process.env.PORT || 3000);

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

async function readPatients() {
  const text = await readFile(dataFile, "utf8");
  return JSON.parse(text);
}

async function writePatients(patients) {
  await mkdir(dataDir, { recursive: true });
  await writeFile(dataFile, `${JSON.stringify(patients, null, 2)}\n`, "utf8");
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

async function parseJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("Invalid JSON body");
  }
}

function validatePatient(input, { partial = false } = {}) {
  const allowed = ["name", "age", "gender", "bloodType", "phone", "email", "diagnosis", "status", "room", "doctor", "admitted", "allergies"];
  const patient = {};
  for (const key of allowed) {
    if (input[key] !== undefined) patient[key] = input[key];
  }

  if (!partial) {
    if (!patient.name || !patient.name.trim()) throw new Error("Patient name is required");
    if (!patient.gender) throw new Error("Gender is required");
  }
  if (patient.name !== undefined) patient.name = String(patient.name).trim();
  if (patient.age !== undefined) patient.age = Number(patient.age);
  if (patient.age !== undefined && (!Number.isInteger(patient.age) || patient.age < 0 || patient.age > 130)) {
    throw new Error("Age must be between 0 and 130");
  }
  if (patient.status !== undefined && !["Stable", "Observation", "Critical", "Discharged"].includes(patient.status)) {
    throw new Error("Invalid patient status");
  }
  return patient;
}

async function handleApi(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/patients") {
    const patients = await readPatients();
    const search = (url.searchParams.get("search") || "").trim().toLowerCase();
    const status = url.searchParams.get("status");
    let result = patients;
    if (search) {
      result = result.filter((patient) =>
        [patient.name, patient.diagnosis, patient.doctor, patient.room]
          .join(" ")
          .toLowerCase()
          .includes(search)
      );
    }
    if (status && status !== "All") result = result.filter((patient) => patient.status === status);
    return sendJson(res, 200, result);
  }

  const match = url.pathname.match(/^\/api\/patients\/([^/]+)$/);
  if (match) {
    const id = decodeURIComponent(match[1]);
    const patients = await readPatients();
    const index = patients.findIndex((patient) => patient.id === id);

    if (req.method === "GET") {
      if (index === -1) return sendJson(res, 404, { error: "Patient not found" });
      return sendJson(res, 200, patients[index]);
    }

    if (req.method === "PUT" || req.method === "PATCH") {
      if (index === -1) return sendJson(res, 404, { error: "Patient not found" });
      try {
        const updates = validatePatient(await parseJson(req), { partial: req.method === "PATCH" });
        patients[index] = { ...patients[index], ...updates, updatedAt: new Date().toISOString() };
        await writePatients(patients);
        return sendJson(res, 200, patients[index]);
      } catch (error) {
        return sendJson(res, 400, { error: error.message });
      }
    }

    if (req.method === "DELETE") {
      if (index === -1) return sendJson(res, 404, { error: "Patient not found" });
      const [removed] = patients.splice(index, 1);
      await writePatients(patients);
      return sendJson(res, 200, removed);
    }
  }

  if (req.method === "POST" && url.pathname === "/api/patients") {
    try {
      const input = validatePatient(await parseJson(req));
      const patients = await readPatients();
      const nextNumber = 1000 + patients.length + 1;
      const patient = {
        id: crypto.randomUUID(),
        mrn: `MRN-${nextNumber}`,
        ...input,
        admitted: input.admitted || new Date().toISOString().slice(0, 10),
        updatedAt: new Date().toISOString(),
      };
      patients.unshift(patient);
      await writePatients(patients);
      return sendJson(res, 201, patient);
    } catch (error) {
      return sendJson(res, 400, { error: error.message });
    }
  }

  return sendJson(res, 404, { error: "API endpoint not found" });
}

async function serveStatic(req, res, url) {
  const pathname = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.resolve(publicDir, `.${pathname}`);
  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  try {
    const body = await readFile(filePath);
    res.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  try {
    if (url.pathname.startsWith("/api/")) await handleApi(req, res, url);
    else await serveStatic(req, res, url);
  } catch (error) {
    sendJson(res, 500, { error: error.message || "Internal server error" });
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(port, "0.0.0.0", () => {
    console.log(`CareFlow is running at http://localhost:${port}`);
  });
}
