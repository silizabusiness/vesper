import test from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.VESPER_URL || "http://127.0.0.1:4790";

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, json };
}

test("governed handover flow", async () => {
  const reset = await call("POST", "/api/reset", { role: "physician" });
  assert.equal(reset.status, 200);
  assert.equal(reset.json.phase, "seeded");

  const night = await call("POST", "/api/night/record", { role: "nurse" });
  assert.equal(night.status, 200);
  assert.equal(night.json.learned_by, "nurse-agent");
  const decisionId = night.json.decision.id;

  const handover = await call("POST", "/api/handover/open", { role: "physician" });
  assert.equal(handover.status, 200);
  assert.equal(handover.json.learned_by, "nurse-agent");
  assert.match(String(handover.json.memory.body), /held metoprolol/);

  const nursePromote = await call("POST", "/api/promote", { role: "nurse" });
  assert.equal(nursePromote.json.denied, true);

  const promote = await call("POST", "/api/promote", { role: "physician" });
  assert.equal(promote.status, 200);
  assert.equal(promote.json.promoted, true);

  const collective = await call("POST", "/api/collective", { role: "pharmacist" });
  assert.equal(collective.status, 200);
  assert.ok(collective.json.approved.length >= 1);
  assert.match(collective.json.approved[0].body, /learned by nurse-agent/);

  const billingChart = await call("POST", "/api/chart", { role: "billing" });
  assert.equal(billingChart.json.denied, true);

  const billingOk = await call("POST", "/api/billing", { role: "billing" });
  assert.equal(billingOk.status, 200);
  assert.ok(billingOk.json.items.length >= 1);

  const recon = await call("POST", "/api/reconcile", { role: "pharmacist" });
  assert.equal(recon.status, 200);
  const types = recon.json.findings.map((f: any) => f.type);
  assert.ok(types.includes("conflict"));
  assert.ok(types.includes("missing"));

  const why = await call("GET", "/api/why?role=physician&id=" + decisionId);
  assert.equal(why.status, 200);
  assert.equal(Number(why.json.observation.value), 51);
  assert.match(why.json.rule, /below 55/);
  assert.ok(why.json.turns.length >= 8);
  assert.ok(why.json.reconstruction.length >= 5);

  const whyBilling = await call("GET", "/api/why?role=billing&id=" + decisionId);
  assert.equal(whyBilling.json.denied, true);

  const ledger = await call("GET", "/api/ledger?role=physician");
  assert.equal(ledger.status, 200);
  const denied = ledger.json.rows.filter((r: any) => r.decision === "denied");
  assert.ok(denied.some((r: any) => r.role === "billing" && r.action === "read_chart"));
  assert.ok(denied.some((r: any) => r.role === "nurse" && r.action === "promote"));

  const exported = await call("POST", "/api/ledger/export", { role: "physician" });
  assert.equal(exported.status, 200);
  assert.equal(exported.json.read_back_matches, true);

  const correction = await call("POST", "/api/correction", { role: "nurse" });
  assert.equal(correction.status, 200);
  const timeline = await call("GET", "/api/timeline?role=physician");
  assert.ok(timeline.json.events.some((e: any) => e.title === "Metoprolol held" && e.status === "superseded"));
  assert.ok(timeline.json.events.some((e: any) => e.shift === "next_night"));
});
