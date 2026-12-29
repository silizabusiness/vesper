import test from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.VESPER_URL || "http://127.0.0.1:4790";

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json() };
}

test("patient registry admit, rule, transfer, discharge, billing lock", async () => {
  const reset = await call("POST", "/api/reset", { role: "physician" });
  assert.equal(reset.status, 200);

  const listed = await call("GET", "/api/patients?role=nurse");
  assert.equal(listed.json.patients.length, 11);
  assert.equal(listed.json.suggested_bed, 12);

  const full = await call("POST", "/api/patients", { role: "nurse", age: 74, sex: "F", diagnosis: "Heart failure", medications: "bisoprolol", bed: 3 });
  assert.equal(full.json.failed, true);

  const denied = await call("POST", "/api/patients", { role: "billing", age: 74, sex: "F", diagnosis: "Heart failure", medications: "bisoprolol" });
  assert.equal(denied.json.denied, true);

  const badAge = await call("POST", "/api/patients", { role: "nurse", age: 4, sex: "F", diagnosis: "Heart failure", medications: "none" });
  assert.equal(badAge.json.failed, true);

  await call("POST", "/api/night/record", { role: "nurse" });
  await call("POST", "/api/handover/open", { role: "physician" });
  const promoted = await call("POST", "/api/promote", { role: "physician" });
  assert.equal(promoted.json.promoted, true);

  const discharged = await call("POST", "/api/patients/P-006/discharge", { role: "nurse" });
  assert.equal(discharged.json.freed_bed, 6);
  assert.equal(discharged.json.archived, true);

  const admitted = await call("POST", "/api/patients", { role: "nurse", age: 74, sex: "F", diagnosis: "Heart failure", medications: "bisoprolol" });
  assert.equal(admitted.json.patient_id, "P-013");
  assert.equal(admitted.json.bed, 6);
  assert.equal(admitted.json.rule_applied, true);
  assert.match(String(admitted.json.rule_citation), /Bed 3/);
  assert.ok(admitted.json.memory_scope);

  const moved = await call("POST", "/api/patients/P-002/discharge", { role: "physician" });
  assert.equal(moved.json.freed_bed, 1);
  const transfer = await call("POST", "/api/patients/P-013/transfer", { role: "nurse", bed: 1 });
  assert.equal(transfer.json.bed, 1);

  const billing = await call("GET", "/api/patients?role=billing");
  const row = billing.json.patients.find((p: any) => p.patient_id === "P-013");
  assert.equal(row.clinical_locked, true);
  assert.equal(row.diagnosis, null);

  const ward = await call("GET", "/api/ward");
  const bed1 = ward.json.beds.find((b: any) => b.bed === 1);
  assert.equal(bed1.mrn, "P-013");
  assert.match(String(bed1.alert), /hold and flag/);
});
