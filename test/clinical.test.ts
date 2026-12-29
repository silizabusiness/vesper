import test from "node:test";
import assert from "node:assert/strict";
import { scoreNews2 } from "../src/news2.ts";

const BASE = process.env.VESPER_URL || "http://127.0.0.1:4790";
async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return res.json();
}

test("NEWS2 thresholds", () => {
  const normal = scoreNews2({ rr: 16, spo2: 97, spo2_scale: 1, oxygen: false, sbp: 120, pulse: 72, consciousness: "A", temp: 36.8 });
  assert.equal(normal.total, 0);
  const brady = scoreNews2({ rr: 16, spo2: 97, spo2_scale: 1, oxygen: false, sbp: 120, pulse: 48, consciousness: "A", temp: 36.8 });
  assert.equal(brady.parts.pulse, 1);
  const confused = scoreNews2({ rr: 20, spo2: 95, spo2_scale: 1, oxygen: false, sbp: 112, pulse: 92, consciousness: "C", temp: 37.1 });
  assert.equal(confused.total, 5);
  assert.equal(confused.risk, "medium");
});

test("chart, dashboard, rules and billing denial", async () => {
  await call("POST", "/api/reset", { role: "physician" });
  await call("GET", "/api/patients?role=nurse");
  const dash = await call("GET", "/api/dashboard?role=nurse");
  assert.equal(dash.beds, 12);
  assert.ok(dash.occupied >= 10);
  const chart = await call("GET", "/api/patients/P-001/chart?role=nurse");
  assert.ok(chart.observations.length >= 3);
  const denied = await call("GET", "/api/patients/P-001/chart?role=billing");
  assert.equal(denied.denied, true);
  const vitals = await call("POST", "/api/patients/P-001/vitals", { role: "nurse", rr: 18, spo2: 96, spo2_scale: 1, oxygen: false, sbp: 118, pulse: 62, consciousness: "A", temp: 36.7 });
  assert.equal(vitals.news2.total, 0);
  const rules = await call("GET", "/api/rules?role=physician");
  assert.ok(rules.rules.length >= 2);
  const nurseRule = await call("POST", "/api/rules/2", { role: "nurse", decision: "approved" });
  assert.equal(nurseRule.denied, true);
  const approved = await call("POST", "/api/rules/2", { role: "physician", decision: "approved" });
  assert.equal(approved.rules.find((r: any) => r.id === 2 || r.id === "2").status, "approved");
  const hand = await call("GET", "/api/handover/P-001?role=nurse");
  assert.match(hand.illness_severity, /NEWS2/);
});

test("NEWS2 scale 2 on air at 96% scores 0", () => {
  const s = scoreNews2({ rr: 16, spo2: 96, spo2_scale: 2, oxygen: false, sbp: 120, pulse: 70, consciousness: "A", temp: 36.8 });
  assert.equal(s.parts.spo2, 0);
});

test("ward manager cannot open the clinical chart and can read the ledger", async () => {
  await call("GET", "/api/patients?role=nurse");
  const chart = await call("GET", "/api/patients/P-001/chart?role=ward_manager");
  assert.equal(chart.denied, true);
  const ledger = await call("GET", "/api/ledger?role=ward_manager");
  assert.ok(Array.isArray(ledger.rows));
});

test("chart header carries allergies and ask memory cites a rule", async () => {
  const chart = await call("GET", "/api/patients/P-001/chart?role=nurse");
  assert.match(String(chart.header?.allergies || ""), /Penicillin/);
  const ask = await call("POST", "/api/rules/ask", { role: "nurse", question: "beta-blocker" });
  assert.ok((ask.citations || []).length >= 1);
  const denied = await call("POST", "/api/rules/ask", { role: "billing", question: "beta-blocker" });
  assert.equal(denied.denied, true);
});
