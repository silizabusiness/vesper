import test from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.VESPER_URL || "http://127.0.0.1:4790";

test("relational store is YugabyteDB YSQL, or PostgreSQL when VESPER_DB=postgres", async () => {
  const res = await fetch(BASE + "/api/vault");
  assert.equal(res.status, 200);
  const json = await res.json();
  if (json.engine.engine === "PostgreSQL") {
    // Hosted deployment: Neon PostgreSQL over TLS, same SQL schema.
    assert.match(json.engine.raw, /PostgreSQL/);
    return;
  }
  assert.equal(json.engine.engine, "YugabyteDB");
  assert.equal(json.engine.api, "YSQL");
  assert.match(json.engine.label, /YugabyteDB .* · YSQL/);
  assert.match(json.engine.raw, /YB-/);
});

test("ledger rows persist on YugabyteDB", async () => {
  const reset = await fetch(BASE + "/api/reset", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role: "physician" }) });
  assert.equal(reset.status, 200);
  const denied = await fetch(BASE + "/api/chart", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role: "billing" }) });
  const body = await denied.json();
  assert.equal(body.denied, true);
  const vault = await (await fetch(BASE + "/api/vault")).json();
  assert.ok(vault.ledger.some((r: any) => r.role === "billing" && r.action === "read_chart" && r.decision === "denied"));
});
