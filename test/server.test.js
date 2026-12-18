import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { server } from "../server.js";

async function startServer() {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}

test("serves the dashboard", async () => {
  const baseUrl = await startServer();
  try {
    const response = await fetch(`${baseUrl}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/html/);
    assert.match(await response.text(), /CareFlow/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("lists and filters patients", async () => {
  const baseUrl = await startServer();
  try {
    const allResponse = await fetch(`${baseUrl}/api/patients`);
    assert.equal(allResponse.status, 200);
    const patients = await allResponse.json();
    assert.ok(patients.length >= 1);

    const filteredResponse = await fetch(`${baseUrl}/api/patients?status=Critical`);
    const filtered = await filteredResponse.json();
    assert.ok(filtered.every((patient) => patient.status === "Critical"));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("validates and creates a patient", async () => {
  const baseUrl = await startServer();
  try {
    const invalidResponse = await fetch(`${baseUrl}/api/patients`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ age: 20, gender: "Other" }),
    });
    assert.equal(invalidResponse.status, 400);

    const validResponse = await fetch(`${baseUrl}/api/patients`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Test Patient",
        age: 42,
        gender: "Other",
        status: "Stable",
        diagnosis: "Test",
      }),
    });
    assert.equal(validResponse.status, 201);
    const created = await validResponse.json();
    assert.equal(created.name, "Test Patient");

    await fetch(`${baseUrl}/api/patients/${created.id}`, { method: "DELETE" });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
