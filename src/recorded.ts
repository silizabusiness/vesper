import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Recorded trace captured from a real run (Meko + YSQL). Used only as a fallback when
// Meko Cloud refuses a call because the free allowance is exhausted, so the demo keeps working.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.resolve(HERE, "../static-demo/replay.json");

let records: Record<string, { status: number; body: any }> | null = null;

function load() {
  if (records) return records;
  try {
    records = JSON.parse(fs.readFileSync(FILE, "utf8")).records || {};
  } catch {
    records = {};
  }
  return records!;
}

export function recordedResponse(phase: string, role: string, method: string, pathname: string, search = ""): any | null {
  const recs = load();
  const full = pathname + search;
  const phases = [phase, "*"];
  for (const ph of phases) {
    for (const p of [full, pathname]) {
      for (const r of [role, "*"]) {
        const hit = recs[ph + "|" + r + "|" + method + "|" + p];
        if (hit) return structuredClone(hit.body);
      }
    }
  }
  // Last resort: any phase that recorded this call for this role.
  const suffix = "|" + role + "|" + method + "|" + pathname;
  for (const k of Object.keys(recs)) {
    if (k.endsWith(suffix)) return structuredClone(recs[k].body);
  }
  return null;
}
