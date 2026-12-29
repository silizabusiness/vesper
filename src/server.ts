import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  resetDemo, getState, readChart, readBilling, recordNight, openHandover, promoteLearning,
  readCollective, reconcile, why, listLedger, exportLedger, readArtifact, timeline,
  correctNextNight, benchmark, vaultState, Denied, ensureReady, askMemory, wardBoard, reuseWardRule, listPatients, admitPatient, dischargePatient, transferPatient,
  pool,
} from "./engine.ts";
import { isQuotaError, mekoStats } from "./meko.ts";
import { recordedResponse } from "./recorded.ts";
import { ensureClinical, seedExtraPatients, patientChart, recordVitals, updateMar, addNote, dashboard, listRules, decideRule, handoverPack, askRules } from "./clinical.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.resolve(HERE, "../public");
const PORT = Number(process.env.PORT || 4790);

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

function send(res: http.ServerResponse, status: number, body: unknown) {
  const data = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(data);
}

async function readBody(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return {}; }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  try {
    if (url.pathname === "/health") {
      let db = "unknown";
      try {
        const v = await pool.query("SELECT version() AS v");
        db = String(v.rows[0].v).split(" on ")[0];
      } catch {
        db = "unavailable";
      }
      return send(res, 200, {
        ok: db !== "unavailable",
        database: db,
        memory: /mekodata\.ai/i.test(process.env.MEKO_URL || "") ? "Meko Cloud" : "Meko",
        meko_calls: mekoStats.calls,
        meko_searches: mekoStats.searches,
        meko_memory_adds: mekoStats.adds,
        meko_cache_hits: mekoStats.cacheHits,
      });
    }
    if (url.pathname.startsWith("/api/")) {
      const body = req.method === "POST" ? await readBody(req) : {};
      const role = String(body.role || url.searchParams.get("role") || "physician");
      if (url.pathname === "/api/health" || url.pathname === "/health") return send(res, 200, { ok: true });
      if (url.pathname === "/api/state") return send(res, 200, await getState(role));
      if (url.pathname === "/api/vault") return send(res, 200, await vaultState());
      if (url.pathname === "/api/reset" && req.method === "POST") return send(res, 200, await resetDemo());
      if (url.pathname === "/api/chart" && req.method === "POST") return send(res, 200, await readChart(role));
      if (url.pathname === "/api/billing" && req.method === "POST") return send(res, 200, await readBilling(role));
      if (url.pathname === "/api/night/record" && req.method === "POST") return send(res, 200, await recordNight(role));
      if (url.pathname === "/api/handover/open" && req.method === "POST") return send(res, 200, await openHandover(role));
      if (url.pathname === "/api/promote" && req.method === "POST") return send(res, 200, await promoteLearning(role));
      if (url.pathname === "/api/collective" && req.method === "POST") return send(res, 200, await readCollective(role));
      if (url.pathname === "/api/reconcile" && req.method === "POST") return send(res, 200, await reconcile(role));
      if (url.pathname === "/api/why" && req.method === "GET") return send(res, 200, await why(role, Number(url.searchParams.get("id"))));
      if (url.pathname === "/api/ledger" && req.method === "GET") return send(res, 200, await listLedger(role));
      if (url.pathname === "/api/ledger/export" && req.method === "POST") return send(res, 200, await exportLedger(role));
      if (url.pathname === "/api/ledger/artifact" && req.method === "GET") return send(res, 200, await readArtifact(role, String(url.searchParams.get("hash") || "")));
      if (url.pathname === "/api/timeline" && req.method === "GET") return send(res, 200, await timeline(role));
      if (url.pathname === "/api/correction" && req.method === "POST") return send(res, 200, await correctNextNight(role));
      if (url.pathname === "/api/benchmark" && req.method === "POST") return send(res, 200, await benchmark(role, Number(body.runs || 5)));
      if (url.pathname === "/api/ask" && req.method === "POST") return send(res, 200, await askMemory(role, String(body.question || "")));
      if (url.pathname === "/api/ward") return send(res, 200, await wardBoard());
      if (url.pathname === "/api/ward/reuse" && req.method === "POST") return send(res, 200, await reuseWardRule(role));
      if (url.pathname === "/api/patients" && req.method === "GET") return send(res, 200, await listPatients(role));
      if (url.pathname === "/api/patients" && req.method === "POST") return send(res, 200, await admitPatient(role, body));
      const discharge = url.pathname.match(/^\/api\/patients\/([^/]+)\/discharge$/);
      if (discharge && req.method === "POST") return send(res, 200, await dischargePatient(role, decodeURIComponent(discharge[1])));
      const transfer = url.pathname.match(/^\/api\/patients\/([^/]+)\/transfer$/);
      if (transfer && req.method === "POST") return send(res, 200, await transferPatient(role, decodeURIComponent(transfer[1]), Number(body.bed)));

      if (url.pathname === "/api/dashboard" && req.method === "GET") {
        await ensureClinical(); await seedExtraPatients();
        return send(res, 200, await dashboard(role));
      }
      const chart = url.pathname.match(/^\/api\/patients\/([^/]+)\/chart$/);
      if (chart && req.method === "GET") return send(res, 200, await patientChart(role, decodeURIComponent(chart[1])));
      const vitals = url.pathname.match(/^\/api\/patients\/([^/]+)\/vitals$/);
      if (vitals && req.method === "POST") return send(res, 200, await recordVitals(role, decodeURIComponent(vitals[1]), body));
      const note = url.pathname.match(/^\/api\/patients\/([^/]+)\/notes$/);
      if (note && req.method === "POST") return send(res, 200, await addNote(role, decodeURIComponent(note[1]), body));
      const mar = url.pathname.match(/^\/api\/mar\/(\d+)$/);
      if (mar && req.method === "POST") return send(res, 200, await updateMar(role, Number(mar[1]), body));
      const hand = url.pathname.match(/^\/api\/handover\/([^/]+)$/);
      if (hand && req.method === "GET") return send(res, 200, await handoverPack(role, decodeURIComponent(hand[1])));
      if (url.pathname === "/api/rules/ask" && req.method === "POST") return send(res, 200, await askRules(role, String(body.question || "")));
      if (url.pathname === "/api/rules" && req.method === "GET") return send(res, 200, await listRules(role));
      const rule = url.pathname.match(/^\/api\/rules\/(\d+)$/);
      if (rule && req.method === "POST") return send(res, 200, await decideRule(role, Number(rule[1]), String(body.decision || "")));
      return send(res, 404, { error: "Unknown endpoint" });
    }
    let file = url.pathname === "/" ? "/index.html" : url.pathname;
    file = path.normalize(file).replace(/^(\.\.[/\\])+/, "");
    const full = path.join(PUBLIC, file);
    if (!full.startsWith(PUBLIC) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404); res.end("Not found"); return;
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(full)] || "application/octet-stream" });
    fs.createReadStream(full).pipe(res);
  } catch (e: any) {
    // A denial is a recorded governance decision, returned as a result so the browser does not log a failed request.
    if (e instanceof Denied) return send(res, 200, { denied: true, error: e.reason });
    if (isQuotaError(e) || (e as any)?.quotaFallback) {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      let phase = "seeded";
      try {
        const row = await pool.query("SELECT value FROM demo_state WHERE key='phase'");
        if (row.rows[0]?.value) phase = row.rows[0].value;
      } catch {}
      const role = String(url.searchParams.get("role") || "physician");
      const body = recordedResponse(phase, role, req.method || "GET", url.pathname, url.search);
      if (body && typeof body === "object") {
        return send(res, 200, { ...body, recorded: true, recorded_reason: "Meko Cloud free allowance reached; showing the recorded trace." });
      }
    }
    // Expected rule errors are results, not failed requests, so the browser console stays clean.
    send(res, 200, { error: String(e.message || e), failed: true });
  }
});

const HOST = process.env.HOST || "0.0.0.0";
ensureReady().then((ready) => {
  console.log("Vesper startup: " + ready.reason);
}).catch((e) => {
  console.error("Vesper startup could not seed yet: " + (e && e.message ? e.message : e));
}).finally(() => {
  server.listen(PORT, HOST, () => {
    console.log("Vesper listening on http://" + HOST + ":" + PORT);
  });
});
