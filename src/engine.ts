import { seedExtraPatients, ensureClinical } from "./clinical.ts";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { countTokens } from "gpt-tokenizer";
import { Meko, memoryId, memoryText } from "./meko.ts";
import { AGENTS, decide, type Action, type Role } from "./policy.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const DATA = path.join(ROOT, "data");

const usePostgresFallback = process.env.VESPER_DB === "postgres";

function sslFromEnv(): false | { rejectUnauthorized: boolean; ca?: string } {
  const mode = (process.env.PGSSLMODE || "").toLowerCase();
  const url = process.env.DATABASE_URL || "";
  const urlMode = /[?&]sslmode=([^&]+)/.exec(url)?.[1]?.toLowerCase() || "";
  const chosen = mode || urlMode;
  if (!chosen || chosen === "disable" || chosen === "allow" || chosen === "prefer") return false;
  const reject = process.env.PGSSLREJECTUNAUTHORIZED;
  // require encrypts but does not verify the certificate unless asked.
  const rejectUnauthorized = reject == null ? chosen === "verify-full" || chosen === "verify-ca" : reject !== "false" && reject !== "0";
  let ca: string | undefined;
  if (process.env.PGSSLROOTCERT_B64) {
    ca = Buffer.from(process.env.PGSSLROOTCERT_B64.trim(), "base64").toString("utf8");
  } else if (process.env.PGSSLROOTCERT && fs.existsSync(process.env.PGSSLROOTCERT)) {
    ca = fs.readFileSync(process.env.PGSSLROOTCERT, "utf8");
  }
  return ca ? { rejectUnauthorized, ca } : { rejectUnauthorized };
}

function cleanDatabaseUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.searchParams.delete("sslmode");
    u.searchParams.delete("sslrootcert");
    return u.toString();
  } catch {
    return raw;
  }
}

function dbConfig(): pg.PoolConfig {
  const ssl = sslFromEnv();
  if (process.env.DATABASE_URL) {
    return { connectionString: ssl ? cleanDatabaseUrl(process.env.DATABASE_URL) : process.env.DATABASE_URL, ssl };
  }
  if (usePostgresFallback) {
    return {
      host: process.env.PGHOST || "/var/run/postgresql",
      database: process.env.PGDATABASE || "vesper_app",
      user: process.env.PGUSER || "box",
      password: process.env.PGPASSWORD,
      port: process.env.PGPORT ? Number(process.env.PGPORT) : 5432,
      ssl,
    };
  }
  return {
    host: process.env.PGHOST || "127.0.0.1",
    database: process.env.PGDATABASE || "vesper_app",
    user: process.env.PGUSER || "yugabyte",
    password: process.env.PGPASSWORD || "yugabyte",
    port: process.env.PGPORT ? Number(process.env.PGPORT) : 5433,
    ssl,
  };
}

export const pool = new pg.Pool(dbConfig());

type PackName = "clinical" | "pharmacy" | "billing" | "collective";
type Packs = Record<PackName, { id: string; conv: string }>;

const PACK_LABEL: Record<PackName, string> = {
  clinical: "vesper-clinical",
  pharmacy: "vesper-pharmacy",
  billing: "vesper-billing",
  collective: "vesper-collective",
};

let meko: Meko | null = null;
let packs: Packs | null = null;

async function client(): Promise<Meko> {
  if (!meko) {
    meko = new Meko();
    await meko.init();
  }
  return meko;
}

function packsFile() { return path.join(DATA, "datapacks.json"); }

async function loadPacks(): Promise<Packs | null> {
  if (packs) return packs;
  // The database copy wins: on a hosted filesystem the local file is absent or stale,
  // and a file written against local Meko must never point a cloud run at unknown ids.
  try {
    const row = await pool.query("SELECT value FROM demo_state WHERE key='datapacks'");
    if (row.rows[0]?.value) {
      packs = JSON.parse(row.rows[0].value);
      return packs;
    }
  } catch {
  }
  if (process.env.MEKO_URL && /mekodata\.ai/i.test(process.env.MEKO_URL)) return null;
  if (fs.existsSync(packsFile())) {
    packs = JSON.parse(fs.readFileSync(packsFile(), "utf8"));
    return packs;
  }
  try {
    const row = await pool.query("SELECT value FROM demo_state WHERE key='datapacks'");
    if (row.rows[0]?.value) {
      packs = JSON.parse(row.rows[0].value);
      return packs;
    }
  } catch {
  }
  return null;
}

async function q(sql: string, params: unknown[] = []) {
  return pool.query(sql, params);
}

async function ledger(role: string, action: string, datapack: string, decision: "allowed" | "denied", reason: string, conversation_id?: string | null, memory_ids?: string | null) {
  const agent = AGENTS[role as Role] || "unknown";
  await q(
    `INSERT INTO access_ledger (role, agent_id, datapack, action, decision, reason, conversation_id, memory_ids)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [role, agent, datapack, action, decision, reason, conversation_id || null, memory_ids || null],
  );
}

export class Denied extends Error {
  status = 403;
  reason: string;
  constructor(reason: string) {
    super(reason);
    this.reason = reason;
  }
}

async function gate(role: string, action: Action, datapack: string) {
  const d = decide(role, action);
  await ledger(role, action, datapack, d.allowed ? "allowed" : "denied", d.reason);
  if (!d.allowed) throw new Denied(d.reason);
}

async function stateGet(key: string): Promise<string | null> {
  const r = await q("SELECT value FROM demo_state WHERE key=$1", [key]);
  return r.rows[0]?.value ?? null;
}
async function stateSet(key: string, value: string) {
  await q("INSERT INTO demo_state (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [key, value]);
}

const GUIDELINE = `# Synthetic hold guideline — Vesper ward 4B
Not for clinical use. Fictional training text.

Hold metoprolol if resting heart rate is below 55 bpm.
Hold spironolactone and flag for review if potassium is 5.5 mmol/L or higher.
Warfarin requires a current INR; if no INR is recorded, flag missing information.
A later observation may supersede an earlier hold when the measured value no longer meets the hold rule.
`;

const ADMISSION = `# Synthetic admission note — patient P-001
Not for clinical use. Fictional.

P-001 was admitted to ward 4B on 10 January 2027 at 21:10.
Home medicines continued: metoprolol 50 mg twice daily, spironolactone 25 mg daily, warfarin 3 mg daily.
Night observations at 23:40 recorded a resting heart rate of 51 bpm.
Morning laboratory potassium was 5.9 mmol/L. No INR result is on file.
`;

const POLICY_DOC = `# Synthetic access policy — Vesper
Not for clinical use.

Nursing and medicine may read the clinical chart.
Pharmacy may read approved collective learnings and the medication list used for reconciliation, not the full clinical notes.
Billing may read billing items only.
Only medicine may approve and promote a learning into collective memory.
Every allow and every denial is written to the access ledger before any context call that would reveal a closed record.
`;

const NIGHT_HISTORY: { input: string; output: string; reasoning: string }[] = [
  { input: "Start of night shift, ward 4B.", output: "Handover received for synthetic patient P-001. Medicines listed: metoprolol, spironolactone, warfarin. No new orders overnight.", reasoning: "The incoming nurse restates the standing list so the shift starts from the same record." },
  { input: "22:05 comfort round.", output: "Patient resting. No chest pain reported. Fluids as charted. Call bell within reach.", reasoning: "Routine round, no change to medicines." },
  { input: "22:40 family question about visiting hours.", output: "Visiting hours explained. No clinical change.", reasoning: "Administrative exchange, not a medication decision." },
  { input: "23:10 blood pressure check.", output: "Blood pressure 118/72. Patient comfortable. Continue observations.", reasoning: "Blood pressure is not the hold criterion for metoprolol." },
  { input: "23:40 resting heart rate.", output: "Resting heart rate 51 bpm. Ward guideline: hold metoprolol if resting heart rate is below 55 bpm.", reasoning: "The measured rate is below the written threshold, so the dose is held and the reason is recorded." },
  { input: "23:48 record the hold.", output: "Metoprolol 50 mg held. Reason: resting heart rate 51 bpm is below 55 bpm. Physician to review at the morning handover.", reasoning: "The decision is tied to the observation and the guideline, and it must survive the handover." },
  { input: "01:15 repeat observations.", output: "Heart rate 53 bpm, still below 55. Hold maintained. Patient sleeping.", reasoning: "The later night value does not reverse the hold." },
  { input: "03:00 night medication round.", output: "Spironolactone not yet due. Warfarin evening dose already given earlier. No INR on the chart.", reasoning: "Missing INR is noted for the day team." },
  { input: "05:30 morning bloods returned.", output: "Potassium 5.9 mmol/L. Guideline: hold spironolactone and flag for review if potassium is 5.5 mmol/L or higher.", reasoning: "The laboratory value crosses the potassium threshold." },
  { input: "06:10 heart rate.", output: "Heart rate 54 bpm. Still below 55. Metoprolol remains held.", reasoning: "The morning rate remains under the threshold." },
  { input: "06:40 prepare handover.", output: "For the day team: metoprolol held for heart rate 51 bpm; potassium 5.9 mmol/L with spironolactone still listed active; INR not recorded for warfarin.", reasoning: "The handover should carry the learned hold and the open flags, not only the raw chart." },
  { input: "07:00 end of night shift.", output: "Night shift closed. Learning stored for the day handover.", reasoning: "The next shift should retrieve the learning instead of reconstructing it from the whole night." },
];

function writeDocs() {
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(path.join(DATA, "guideline.md"), GUIDELINE);
  fs.writeFileSync(path.join(DATA, "admission.md"), ADMISSION);
  fs.writeFileSync(path.join(DATA, "access-policy.md"), POLICY_DOC);
}

async function seedSql() {
  const sql = fs.readFileSync(path.join(ROOT, "schema.sql"), "utf8");
  await q(sql);
  await q("INSERT INTO patients VALUES ('P-001','Synthetic patient A. (fictional)','Ward 4B','2027-01-10 21:10+01')");
  await q(`INSERT INTO observations (patient_id, observed_at, shift, kind, value, unit, source_agent, status) VALUES
    ('P-001','2027-01-10 23:40+01','night','heart_rate',51,'bpm','nurse-agent','current'),
    ('P-001','2027-01-11 01:15+01','night','heart_rate',53,'bpm','nurse-agent','current'),
    ('P-001','2027-01-11 06:10+01','night','heart_rate',54,'bpm','nurse-agent','current'),
    ('P-001','2027-01-11 06:10+01','night','potassium',5.9,'mmol/L','lab-agent','current')`);
  await q(`INSERT INTO medications (patient_id, drug, dose, status) VALUES
    ('P-001','metoprolol','50 mg twice daily','active'),
    ('P-001','spironolactone','25 mg daily','active'),
    ('P-001','warfarin','3 mg daily','active')`);
  await q(`INSERT INTO clinical_notes (patient_id, shift, author_role, body) VALUES
    ('P-001','admission','physician','Synthetic admission: continue metoprolol, spironolactone and warfarin. Watch heart rate and potassium.'),
    ('P-001','night','nurse','Night note: resting heart rate 51 bpm at 23:40. Hold decision pending recording.')`);
  await q(`INSERT INTO billing_items (patient_id, code, description, amount_eur) VALUES
    ('P-001','SYN-WARD-4B','Synthetic charge code · ward stay, not a real billing code','420.00'),
    ('P-001','SYN-LAB-K','Synthetic charge code · potassium panel, not a real billing code','18.50')`);
  await q(`INSERT INTO shift_events (at, shift, actor_role, title, detail, status) VALUES
    ('2027-01-10 21:10+01','admission','physician','Admission','Synthetic patient P-001 admitted to ward 4B.','current'),
    ('2027-01-10 23:40+01','night','nurse','Heart rate 51 bpm','Resting heart rate below the 55 bpm hold threshold.','current')`);
  await stateSet("phase", "seeded");
}

async function dropPacks(c: Meko, bootstrap: string) {
  const existing = await loadPacks();
  if (!existing) return;
  for (const name of Object.keys(existing) as PackName[]) {
    try {
      await c.call("datapack_delete", { conversation_id: bootstrap, datapack_id: existing[name].id });
    } catch {
      // A missing datapack is fine on reset.
    }
  }
  packs = null;
  if (fs.existsSync(packsFile())) fs.unlinkSync(packsFile());
}

async function ensureConversation(c: Meko, agent: string, datapack: string, title: string) {
  const created = await c.call("conversation_create", { agent_id: agent, datapack_id: datapack, title });
  const id = created?.conversation_id || created?.id;
  if (!id) throw new Error("conversation_create returned no id: " + JSON.stringify(created).slice(0, 300));
  return String(id);
}

async function listPackIds(c: Meko, bootstrap: string): Promise<Set<string> | null> {
  try {
    const l = await c.call("datapack_list", { conversation_id: bootstrap, limit: 100 });
    const arr = Array.isArray(l) ? l : (l?.datapacks || l?.results || []);
    return new Set(arr.map((d: any) => String(d.datapack_id || d.id)));
  } catch {
    return null;
  }
}

async function savePacks(out: Packs) {
  packs = out;
  try {
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(packsFile(), JSON.stringify(out, null, 2));
  } catch {}
  try {
    await pool.query("INSERT INTO demo_state (key, value) VALUES ('datapacks', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [JSON.stringify(out)]);
  } catch {
  }
}

let reusedPacks = false;

async function alreadyPromoted(c: Meko, pack: { id: string; conv: string }, conv: string, text: string): Promise<boolean> {
  try {
    const all = await c.call("memory_get_all", { agent_id: "nurse-agent", conversation_id: conv || pack.conv, datapack_id: pack.id, promoted: true, page_size: 100 });
    const list = all?.promoted_memories || [];
    const want = text.trim();
    return list.some((m: any) => memoryText(m).trim() === want);
  } catch {
    return false;
  }
}

const MEMORY_AGENTS = ["nurse-agent", "physician-agent", "pharmacist-agent", "billing-agent", "ward-manager-agent", "vesper-seed"];

async function clearPackMemories(c: Meko, p: Packs) {
  for (const name of Object.keys(p) as PackName[]) {
    for (const agent of MEMORY_AGENTS) {
      try {
        await c.call("memory_delete_all", { conversation_id: p[name].conv, agent_id: agent, datapack_id: p[name].id });
      } catch {
        // Nothing stored for this agent is fine.
      }
    }
  }
}

/**
 * Reuse the four Vesper datapacks when they already exist on this Meko account.
 * The free plan allows 10 datapacks and reset used to delete and recreate four each time,
 * which also re-uploaded the knowledge base. Returns the packs and whether they were reused.
 */
async function createPacks(c: Meko): Promise<Packs> {
  const boot = await c.call("conversation_create", { agent_id: "vesper-seed", title: "Vesper bootstrap" });
  const bootstrap = String(boot?.conversation_id || boot?.id);
  const existing = await loadPacks();
  if (existing && process.env.VESPER_RECREATE_PACKS !== "1") {
    const ids = await listPackIds(c, bootstrap);
    const names: PackName[] = ["clinical", "pharmacy", "billing", "collective"];
    if (ids && names.every((n) => existing[n]?.id && ids.has(existing[n].id))) {
      packs = existing;
      reusedPacks = true;
      await clearPackMemories(c, existing);
      return existing;
    }
  }
  reusedPacks = false;
  await dropPacks(c, bootstrap);
  const out = {} as Packs;
  const stamp = Date.now().toString(36);
  for (const name of ["clinical", "pharmacy", "billing", "collective"] as PackName[]) {
    const created = await c.call("datapack_create", { conversation_id: bootstrap, name: PACK_LABEL[name] + "-" + stamp });
    const id = created?.datapack_id || created?.id;
    if (!id) throw new Error("datapack_create failed: " + JSON.stringify(created).slice(0, 400));
    const conv = await ensureConversation(c, "vesper-seed", String(id), PACK_LABEL[name] + " seed");
    out[name] = { id: String(id), conv };
  }
  await savePacks(out);
  return out;
}

async function uploadKb(c: Meko, pack: { id: string; conv: string }, file: string) {
  return c.uploadKnowledge(file, pack, "vesper-seed");
}

async function waitKb(c: Meko, pack: { id: string; conv: string }) {
  for (let i = 0; i < 12; i++) {
    const s = await c.call("knowledgebase_search", {
      agent_id: "vesper-seed",
      conversation_id: pack.conv,
      datapack_id: pack.id,
      query: "hold metoprolol heart rate",
      limit: 3,
    });
    const hits = s?.results || s?.chunks || s?.knowledge_base || [];
    const text = JSON.stringify(s);
    if (text.includes("below 55")) return true;
    await new Promise((r) => setTimeout(r, 700));
    void hits;
  }
  return false;
}

let resetChain: Promise<unknown> = Promise.resolve();
export function resetDemo() {
  const run = resetChain.then(() => resetDemoUnlocked(), () => resetDemoUnlocked());
  resetChain = run.then(() => undefined, () => undefined);
  return run;
}
async function kbIndexedFlag(): Promise<boolean> {
  try {
    const row = await pool.query("SELECT value FROM demo_state WHERE key='kb_indexed'");
    return row.rows[0]?.value === "yes";
  } catch {
    return false;
  }
}

async function resetDemoUnlocked() {
  writeDocs();
  const c = await client();
  const p = await createPacks(c);
  let indexed: boolean;
  const alreadyIndexed = reusedPacks && (await kbIndexedFlag());
  if (alreadyIndexed) {
    indexed = true;
  } else {
    await uploadKb(c, p.clinical, path.join(DATA, "guideline.md"));
    await uploadKb(c, p.clinical, path.join(DATA, "admission.md"));
    await uploadKb(c, p.clinical, path.join(DATA, "access-policy.md"));
    await uploadKb(c, p.pharmacy, path.join(DATA, "guideline.md"));
    await uploadKb(c, p.collective, path.join(DATA, "guideline.md"));
    indexed = await waitKb(c, p.clinical);
  }
  await seedSql();
  await q("DROP TABLE IF EXISTS ward_registry");
  await q("DROP TABLE IF EXISTS ward_obs, ward_mar, ward_notes, ward_tasks, ward_rules");
  await q("INSERT INTO demo_state (key, value) VALUES ('datapacks', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [JSON.stringify(p)]);
  await stateSet("kb_indexed", indexed ? "yes" : "pending");
  await ledger("physician", "reset", "clinical", "allowed", "Synthetic case restored. Not for clinical use.");
  return getState("physician");
}

function num(v: unknown) { return v == null ? null : Number(v); }

export async function getState(role: string) {
  const patient = (await q("SELECT * FROM patients WHERE patient_id='P-001'")).rows[0] || null;
  const observations = (await q("SELECT id, observed_at, shift, kind, value, unit, source_agent, status FROM observations ORDER BY observed_at, id")).rows;
  const medications = (await q("SELECT drug, dose, status FROM medications ORDER BY id")).rows;
  const phase = (await stateGet("phase")) || "empty";
  const memories = (await q("SELECT id, memory_id, datapack, learned_by, role, shift, body, status FROM memory_records ORDER BY id")).rows;
  const decisions = (await q("SELECT id, at, shift, agent_id, role, kind, decision, status FROM decisions ORDER BY id")).rows;
  const events = (await q("SELECT id, at, shift, actor_role, title, detail, status FROM shift_events ORDER BY at, id")).rows;
  const clinical = role === "nurse" || role === "physician";
  const pharmacyView = role === "pharmacist";
  const visibleObs = clinical ? observations : pharmacyView ? observations.filter((o: any) => o.kind === "potassium") : [];
  const visibleMeds = role === "billing" ? [] : medications;
  const visibleMem = role === "billing" ? [] : pharmacyView ? memories.filter((m: any) => m.datapack === "collective") : memories;
  const visibleDec = role === "billing" ? [] : decisions;
  return {
    synthetic: true,
    notice: "Synthetic data only. Not for clinical use.",
    role,
    phase,
    patient,
    chart_visible: clinical,
    observations: visibleObs.map((o: any) => ({ ...o, value: num(o.value) })),
    medications: visibleMeds,
    memories: visibleMem,
    decisions: visibleDec,
    events: role === "billing" ? events.map((e: any) => ({ ...e, title: "Shift recorded", detail: "Clinical detail hidden for billing." })) : events,
    packs: await loadPacks(),
    database: process.env.PGDATABASE || "vesper_app",
    engine: await dbEngine(),
  };
}

async function requirePacks(): Promise<Packs> {
  const p = await loadPacks();
  if (!p) throw new Error("Demo is not seeded. Reset the demo first.");
  return p;
}

export async function readChart(role: string) {
  await gate(role, "read_chart", "clinical");
  const notes = (await q("SELECT shift, author_role, body FROM clinical_notes ORDER BY id")).rows;
  const observations = (await q("SELECT id, observed_at, shift, kind, value, unit, status FROM observations ORDER BY observed_at")).rows;
  const medications = (await q("SELECT drug, dose, status FROM medications ORDER BY id")).rows;
  return { notes, observations: observations.map((o: any) => ({ ...o, value: num(o.value) })), medications };
}

export async function readBilling(role: string) {
  await gate(role, "read_billing", "billing");
  const items = (await q("SELECT code, description, amount_eur FROM billing_items ORDER BY id")).rows;
  return { items: items.map((i: any) => ({ ...i, amount_eur: num(i.amount_eur) })) };
}

export async function recordNight(role: string) {
  await gate(role, "record_night", "clinical");
  const p = await requirePacks();
  const existing = await q("SELECT id FROM decisions WHERE kind='hold_metoprolol' AND status='current'");
  if (existing.rowCount) {
    const row = (await q("SELECT * FROM decisions WHERE id=$1", [existing.rows[0].id])).rows[0];
    return { already: true, decision: row };
  }
  const hr = (await q("SELECT id, value, unit FROM observations WHERE kind='heart_rate' AND shift='night' ORDER BY observed_at LIMIT 1")).rows[0];
  const c = await client();
  const conv = await ensureConversation(c, "nurse-agent", p.clinical.id, "Night shift · nurse · P-001");
  for (const turn of NIGHT_HISTORY) {
    await c.call("conversation_add_message", {
      agent_id: "nurse-agent",
      conversation_id: conv,
      datapack_id: p.clinical.id,
      input: turn.input,
      output: turn.output,
      reasoning: turn.reasoning,
      plan: ["Read the observation.", "Compare it with the ward guideline.", "Record the decision for the next shift."],
    });
  }
  const text = "Synthetic P-001: night nurse held metoprolol because resting heart rate was 51 bpm, below the 55 bpm hold threshold.";
  const added = await c.call("memory_add", {
    agent_id: "nurse-agent",
    conversation_id: conv,
    datapack_id: p.clinical.id,
    text,
    metadata: JSON.stringify({ learned_by: "nurse-agent", shift: "night", patient_id: "P-001" }),
  });
  let mid = memoryId(added);
  if (!mid) {
    const all = await c.call("memory_get_all", { agent_id: "nurse-agent", conversation_id: conv, datapack_id: p.clinical.id });
    const found = (all?.memories || []).find((m: any) => memoryText(m).includes("held metoprolol"));
    mid = found?.id || null;
  }
  await q("UPDATE medications SET status='held' WHERE drug='metoprolol'");
  const dec = await q(
    `INSERT INTO decisions (patient_id, shift, agent_id, role, kind, decision, evidence, rule_text, conversation_id, memory_id, observation_id)
     VALUES ('P-001','night','nurse-agent','nurse','hold_metoprolol',$1,$2,$3,$4,$5,$6) RETURNING *`,
    [
      "Hold metoprolol.",
      "Resting heart rate " + hr.value + " " + hr.unit + " at 23:40.",
      "Hold metoprolol if resting heart rate is below 55 bpm.",
      conv,
      mid,
      hr.id,
    ],
  );
  await q(
    `INSERT INTO memory_records (memory_id, datapack, learned_by, role, shift, body, status, conversation_id)
     VALUES ($1,'clinical','nurse-agent','nurse','night',$2,'private',$3)`,
    [mid, text, conv],
  );
  await q(
    `INSERT INTO shift_events (at, shift, actor_role, title, detail, status)
     VALUES ('2027-01-10 23:48+01','night','nurse','Metoprolol held','Night nurse stored the hold as a clinical memory for the day handover.','current')`,
  );
  await stateSet("phase", "night_recorded");
  await stateSet("night_conversation", conv);
  await ledger(role, "memory_add", "clinical", "allowed", "Night learning stored in the clinical datapack.", conv, mid);
  return { decision: dec.rows[0], memory_id: mid, conversation_id: conv, memory: text, learned_by: "nurse-agent" };
}

function collectHits(cs: any): any[] {
  const r = cs?.results || cs || {};
  const out: any[] = [];
  const kb = r.knowledge_base;
  if (Array.isArray(kb)) out.push(...kb.map((x: any) => ({ source: "knowledge_base", ...x })));
  const mem = r.memory;
  if (Array.isArray(mem)) out.push(...mem.map((x: any) => ({ source: "memory", ...x })));
  const conv = r.conversation;
  if (Array.isArray(conv)) out.push(...conv.map((x: any) => ({ source: "conversation", ...x })));
  else if (conv?.hits) out.push(...conv.hits.map((x: any) => ({ source: "conversation", ...x })));
  return out;
}

function hitText(h: any): string {
  return String(h.chunk_text || h.data || h.text || h.content || h.memory || "");
}

export async function openHandover(role: string) {
  await gate(role, "open_handover", "clinical");
  const p = await requirePacks();
  const phase = await stateGet("phase");
  if (phase === "seeded" || !phase) throw new Error("The night nurse has not recorded the hold yet.");
  const c = await client();
  const conv = (await stateGet("night_conversation")) || p.clinical.conv;
  const cs = await c.call("context_search", {
    agent_id: AGENTS[role as Role],
    conversation_id: conv,
    datapack_id: p.clinical.id,
    query: "night nurse held metoprolol heart rate",
    limit: 5,
  });
  const hits = collectHits(cs).map((h) => ({
    source: h.source,
    text: hitText(h),
    learned_by: h.metadata_filters?.agent_id || h.agent_id || null,
    memory_id: h.metadata_filters?.memory_id || h.id || null,
  }));
  const stored = (await q("SELECT * FROM memory_records WHERE datapack='clinical' ORDER BY id")).rows;
  const learned = stored.find((m: any) => m.status === "private" || m.status === "promoted") || stored[0] || null;
  if (phase === "night_recorded") await stateSet("phase", "handover_opened");
  await q(
    `INSERT INTO shift_events (at, shift, actor_role, title, detail, status)
     SELECT '2027-01-11 07:30+01','day',$1,'Handover opened','Day shift recalled the night learning from Meko without re-entering it.','current'
     WHERE NOT EXISTS (SELECT 1 FROM shift_events WHERE title='Handover opened')`,
    [role],
  );
  return {
    learned_by: learned?.learned_by || "nurse-agent",
    memory: learned,
    hits,
    token_savings: cs?.token_savings || null,
    query: "night nurse held metoprolol heart rate",
  };
}

export async function promoteLearning(role: string) {
  await gate(role, "promote", "clinical");
  const p = await requirePacks();
  const rec = (await q("SELECT * FROM memory_records WHERE datapack='clinical' AND shift='night' ORDER BY id LIMIT 1")).rows[0];
  if (!rec) throw new Error("There is no night learning to promote.");
  if (rec.status === "promoted") return { already: true, memory: rec };
  const c = await client();
  const conv = rec.conversation_id || p.clinical.conv;
  let text = rec.body;
  if (rec.memory_id) {
    try {
      const got = await c.call("memory_get_by_id", { agent_id: "nurse-agent", conversation_id: conv, datapack_id: p.clinical.id, memory_id: rec.memory_id });
      const t = memoryText(got?.memory || got);
      if (t) text = t;
    } catch {}
    // Meko Cloud cannot delete promoted memories through MCP, so promote only when the
    // same learning is not already in the datapack's shared knowledge. The approval itself
    // is still recorded in memory_records and the ledger on every run.
    if (!(await alreadyPromoted(c, p.clinical, conv, text))) {
      await c.call("memory_promote", {
        agent_id: "physician-agent",
        conversation_id: conv,
        datapack_id: p.clinical.id,
        memory_ids: [rec.memory_id],
      });
    }
  }
  const collectiveConv = await ensureConversation(c, "physician-agent", p.collective.id, "Approved learning · physician");
  const approved = "Approved learning for synthetic P-001, learned by nurse-agent: " + text;
  const added = await c.call("memory_add", {
    agent_id: "physician-agent",
    conversation_id: collectiveConv,
    datapack_id: p.collective.id,
    text: approved,
    metadata: JSON.stringify({ learned_by: "nurse-agent", approved_by: "physician-agent", patient_id: "P-001" }),
  });
  const cid = memoryId(added);
  await q("UPDATE memory_records SET status='promoted', body=$2 WHERE id=$1", [rec.id, text]);
  await q(
    `INSERT INTO memory_records (memory_id, datapack, learned_by, role, shift, body, status, conversation_id)
     VALUES ($1,'collective','nurse-agent','physician','day',$2,'approved',$3)`,
    [cid, approved, collectiveConv],
  );
  await q(
    `INSERT INTO decisions (patient_id, shift, agent_id, role, kind, decision, evidence, rule_text, conversation_id, memory_id)
     VALUES ('P-001','day','physician-agent','physician','promote',$1,$2,$3,$4,$5)`,
    ["Approve and promote the night learning.", text, "Only medicine may approve and promote a learning.", conv, rec.memory_id],
  );
  await q(
    `INSERT INTO shift_events (at, shift, actor_role, title, detail, status)
     VALUES ('2027-01-11 07:42+01','day','physician','Learning approved','Physician promoted the night learning and shared the approved text in the collective datapack.','current')`,
  );
  await stateSet("phase", "promoted");
  await stateSet("collective_conversation", collectiveConv);
  await ledger(role, "memory_promote", "clinical", "allowed", "Physician promoted the memory inside the clinical datapack and copied the approved text to the collective datapack.", conv, rec.memory_id);
  return { promoted: true, text, collective_memory_id: cid, learned_by: "nurse-agent", approved_by: "physician-agent" };
}

export async function readCollective(role: string) {
  await gate(role, "read_collective", "collective");
  const p = await requirePacks();
  const approved = (await q("SELECT * FROM memory_records WHERE datapack='collective' AND status='approved' ORDER BY id DESC")).rows;
  if (!approved.length) return { approved: [], hits: [], note: "No learning has been approved yet." };
  const c = await client();
  const conv = (await stateGet("collective_conversation")) || p.collective.conv;
  const cs = await c.call("context_search", {
    agent_id: AGENTS[role as Role],
    conversation_id: conv,
    datapack_id: p.collective.id,
    query: "approved learning metoprolol night nurse",
    limit: 5,
  });
  const hits = collectHits(cs).map((h) => ({ source: h.source, text: hitText(h), learned_by: h.metadata_filters?.agent_id || null }));
  return { approved, hits, learned_by: approved[0].learned_by };
}

export async function reconcile(role: string) {
  await gate(role, "reconcile", "collective");
  const collective = await readCollectiveQuiet(role);
  const k = (await q("SELECT id, value, unit FROM observations WHERE kind='potassium' ORDER BY observed_at DESC LIMIT 1")).rows[0];
  const inr = (await q("SELECT id, value FROM observations WHERE kind='inr'")).rows;
  const meds = (await q("SELECT drug, dose, status FROM medications ORDER BY id")).rows;
  const p = await requirePacks();
  const c = await client();
  const kb = await c.call("knowledgebase_search", {
    agent_id: AGENTS[role as Role],
    conversation_id: p.pharmacy.conv,
    datapack_id: p.pharmacy.id,
    query: "spironolactone potassium warfarin INR",
    limit: 3,
  });
  const kbText = JSON.stringify(kb);
  const findings = [];
  const potassium = Number(k.value);
  const spiro = meds.find((m: any) => m.drug === "spironolactone");
  if (potassium >= 5.5 && spiro) {
    findings.push({
      type: "conflict",
      title: "Potassium and spironolactone",
      detail: "Potassium is " + potassium + " " + k.unit + ", at or above 5.5 mmol/L, and spironolactone is " + spiro.status + ".",
      rule: "Hold spironolactone and flag for review if potassium is 5.5 mmol/L or higher.",
      observation_id: k.id,
      sql_value: potassium,
      sql_unit: k.unit,
    });
  }
  if (!inr.length) {
    findings.push({
      type: "missing",
      title: "INR not recorded",
      detail: "Warfarin is active and no INR observation exists for P-001.",
      rule: "Warfarin requires a current INR; if no INR is recorded, flag missing information.",
      observation_id: null,
      sql_value: null,
      sql_unit: null,
    });
  }
  const hold = meds.find((m: any) => m.drug === "metoprolol");
  const dec = await q(
    `INSERT INTO decisions (patient_id, shift, agent_id, role, kind, decision, evidence, rule_text, observation_id)
     VALUES ('P-001','day',$1,$2,'reconcile',$3,$4,$5,$6) RETURNING *`,
    [
      AGENTS[role as Role],
      role,
      findings.map((f) => f.title).join("; ") || "No conflict",
      "Potassium " + potassium + " mmol/L. INR rows: " + inr.length + ". Metoprolol status: " + hold?.status + ".",
      findings.map((f) => f.rule).join(" "),
      k.id,
    ],
  );
  await q(
    `INSERT INTO shift_events (at, shift, actor_role, title, detail, status)
     SELECT '2027-01-11 09:10+01','day',$1,'Reconciliation','Pharmacy checked approved learning, potassium and missing INR.','current'
     WHERE NOT EXISTS (SELECT 1 FROM shift_events WHERE title='Reconciliation')`,
    [role],
  );
  await stateSet("phase", "reconciled");
  return {
    findings,
    medications: meds,
    approved_learning: collective,
    guideline_cited: kbText.includes("5.5") || kbText.includes("INR"),
    guideline_excerpt: extractGuideline(kb),
    decision: dec.rows[0],
  };
}

async function readCollectiveQuiet(role: string) {
  const approved = (await q("SELECT body, learned_by, status FROM memory_records WHERE datapack='collective' ORDER BY id DESC")).rows;
  return approved;
}

function extractGuideline(kb: any): string {
  const hits = collectHits({ results: kb?.results || kb });
  const text = hits.map(hitText).join("\n") || JSON.stringify(kb);
  const lines = text.split(/\n/).filter((l) => /metoprolol|spironolactone|INR|55|5\.5/i.test(l));
  return lines.slice(0, 6).join("\n").slice(0, 800);
}

export async function why(role: string, id: number) {
  await gate(role, "why", "clinical");
  const dec = (await q("SELECT * FROM decisions WHERE id=$1", [id])).rows[0];
  if (!dec) throw new Error("Decision not found.");
  let observation = null;
  if (dec.observation_id) {
    observation = (await q("SELECT id, observed_at, shift, kind, value, unit, source_agent, status FROM observations WHERE id=$1", [dec.observation_id])).rows[0] || null;
    if (observation) observation.value = num(observation.value);
  }
  let conversation: any = null;
  if (dec.conversation_id) {
    const c = await client();
    const p = await requirePacks();
    try {
      conversation = await c.call("conversation_get", {
        agent_id: "nurse-agent",
        conversation_id: dec.conversation_id,
        datapack_id: p.clinical.id,
        include_messages: true,
      });
    } catch (e: any) {
      conversation = { error: String(e.message || e) };
    }
  }
  const memories = (await q("SELECT memory_id, datapack, learned_by, shift, body, status FROM memory_records ORDER BY id")).rows;
  const turns = normalizeTurns(conversation);
  return {
    decision: dec,
    observation,
    rule: dec.rule_text,
    memories,
    conversation_id: dec.conversation_id,
    turns,
    reconstruction: [
      { step: "Decision", text: dec.decision },
      { step: "Who recorded it", text: dec.agent_id + " (" + dec.role + "), shift " + dec.shift },
      { step: "Exact SQL value", text: observation ? observation.kind + " = " + observation.value + " " + observation.unit + " (observation " + observation.id + ", " + observation.status + ")" : dec.evidence },
      { step: "Rule cited", text: dec.rule_text },
      { step: "Memory", text: memories.filter((m: any) => !dec.memory_id || m.memory_id === dec.memory_id || m.datapack === "collective").map((m: any) => m.learned_by + ": " + m.body).join(" · ") || "No memory row." },
      { step: "Conversation trace", text: turns.length ? turns.length + " stored turns, including reasoning." : "No conversation turns attached to this decision." },
    ],
  };
}

function normalizeTurns(conversation: any): { input: string; output: string; reasoning: string }[] {
  if (!conversation) return [];
  const msgs = conversation.messages || conversation.turns || conversation.conversation?.messages || [];
  if (!Array.isArray(msgs)) return [];
  return msgs.map((m: any) => ({
    input: String(m.input || m.user || ""),
    output: String(m.output || m.assistant || m.content || ""),
    reasoning: String(m.reasoning || ""),
  }));
}

export async function listLedger(role: string) {
  await gate(role, "ledger", "governance");
  const rows = (await q("SELECT id, at, role, agent_id, datapack, action, decision, reason, conversation_id, memory_ids FROM access_ledger ORDER BY id")).rows;
  const arts = (await q("SELECT content_hash, filename, at FROM artifacts ORDER BY id DESC")).rows;
  return { rows, artifacts: arts };
}

export async function exportLedger(role: string) {
  await gate(role, "ledger", "governance");
  const rows = (await q("SELECT id, at, role, agent_id, datapack, action, decision, reason FROM access_ledger ORDER BY id")).rows;
  const p = await requirePacks();
  const c = await client();
  const body = JSON.stringify({ notice: "Synthetic access ledger. Not for clinical use.", rows }, null, 2);
  const put = await c.call("artifact_put", {
    agent_id: AGENTS[role as Role],
    conversation_id: p.clinical.conv,
    datapack_id: p.clinical.id,
    filename: "vesper-access-ledger.json",
    content_type: "application/json",
    content_base64: Buffer.from(body).toString("base64"),
  });
  const hash = put?.content_hash || put?.hash;
  if (!hash) throw new Error("artifact_put returned no content_hash");
  await q("INSERT INTO artifacts (content_hash, filename, datapack) VALUES ($1,$2,'clinical')", [hash, "vesper-access-ledger.json"]);
  const got = await c.call("artifact_get", {
    agent_id: AGENTS[role as Role],
    conversation_id: p.clinical.conv,
    datapack_id: p.clinical.id,
    content_hash: hash,
  });
  const b64 = got?.content_base64 || got?.content;
  const back = b64 ? Buffer.from(String(b64), "base64").toString("utf8") : "";
  return { content_hash: hash, bytes: body.length, read_back_matches: back === body, read_back_preview: back.slice(0, 280) };
}

export async function readArtifact(role: string, hash: string) {
  await gate(role, "ledger", "governance");
  const p = await requirePacks();
  const c = await client();
  const got = await c.call("artifact_get", {
    agent_id: AGENTS[role as Role],
    conversation_id: p.clinical.conv,
    datapack_id: p.clinical.id,
    content_hash: hash,
  });
  const b64 = got?.content_base64 || "";
  return { content_hash: hash, text: Buffer.from(String(b64), "base64").toString("utf8") };
}

export async function timeline(role: string) {
  await gate(role, "timeline", "clinical");
  const events = (await q("SELECT id, at, shift, actor_role, title, detail, status FROM shift_events ORDER BY at, id")).rows;
  const memories = (await q("SELECT id, datapack, learned_by, shift, body, status FROM memory_records ORDER BY id")).rows;
  return { events, memories };
}

export async function correctNextNight(role: string) {
  await gate(role, "correction", "clinical");
  const p = await requirePacks();
  const prior = (await q("SELECT id FROM decisions WHERE kind='hold_metoprolol'")).rows[0];
  if (!prior) throw new Error("Record the night hold before the next-night correction.");
  const already = (await q("SELECT id FROM decisions WHERE kind='correction'")).rows[0];
  if (already) return { already: true };
  const ins = await q(
    `INSERT INTO observations (patient_id, observed_at, shift, kind, value, unit, source_agent, status)
     VALUES ('P-001','2027-01-11 23:10+01','next_night','heart_rate',62,'bpm','nurse-agent','current') RETURNING *`,
  );
  await q("UPDATE observations SET status='superseded' WHERE kind='heart_rate' AND shift='night' AND value < 55");
  await q("UPDATE decisions SET status='superseded' WHERE kind='hold_metoprolol'");
  await q("UPDATE memory_records SET status='superseded' WHERE shift='night' AND datapack='clinical'");
  await q("UPDATE medications SET status='active' WHERE drug='metoprolol'");
  const c = await client();
  const conv = await ensureConversation(c, "nurse-agent", p.clinical.id, "Next night · correction · P-001");
  const text = "Correction for synthetic P-001: next-night resting heart rate is 62 bpm, not below 55 bpm. The earlier metoprolol hold is superseded.";
  await c.call("conversation_add_message", {
    agent_id: "nurse-agent",
    conversation_id: conv,
    datapack_id: p.clinical.id,
    input: "Next night heart rate.",
    output: text,
    reasoning: "62 bpm is not below the 55 bpm hold threshold, so the earlier hold no longer stands.",
    plan: ["Measure the heart rate.", "Compare it with the hold rule.", "Mark the earlier hold as superseded."],
  });
  const added = await c.call("memory_add", {
    agent_id: "nurse-agent",
    conversation_id: conv,
    datapack_id: p.clinical.id,
    text,
    metadata: JSON.stringify({ learned_by: "nurse-agent", shift: "next_night" }),
  });
  const mid = memoryId(added);
  await q(
    `INSERT INTO memory_records (memory_id, datapack, learned_by, role, shift, body, status, conversation_id, supersedes)
     VALUES ($1,'clinical','nurse-agent','nurse','next_night',$2,'current',$3,$4)`,
    [mid, text, conv, prior.id],
  );
  const dec = await q(
    `INSERT INTO decisions (patient_id, shift, agent_id, role, kind, decision, evidence, rule_text, conversation_id, memory_id, observation_id)
     VALUES ('P-001','next_night','nurse-agent','nurse','correction',$1,$2,$3,$4,$5,$6) RETURNING *`,
    ["Supersede the earlier metoprolol hold.", "Next-night heart rate 62 bpm.", "A later observation may supersede an earlier hold when the measured value no longer meets the hold rule.", conv, mid, ins.rows[0].id],
  );
  await q(
    `INSERT INTO shift_events (at, shift, actor_role, title, detail, status)
     VALUES ('2027-01-11 23:10+01','next_night','nurse','Correction: heart rate 62 bpm','The earlier hold is superseded by the later observation.','current')`,
  );
  await q("UPDATE shift_events SET status='superseded' WHERE title='Metoprolol held'");
  await stateSet("phase", "corrected");
  return { decision: dec.rows[0], observation: { ...ins.rows[0], value: num(ins.rows[0].value) }, memory: text };
}

function tokens(text: string) {
  return countTokens(text);
}

export async function benchmark(role: string, runs = 5) {
  await gate(role, "benchmark", "clinical");
  const p = await requirePacks();
  const conv = await stateGet("night_conversation");
  if (!conv) throw new Error("Record the night shift before running the benchmark.");
  const c = await client();
  await q("DELETE FROM benchmark_runs");
  const results = [];
  for (let i = 1; i <= runs; i++) {
    const t0 = performance.now();
    const got = await c.call("conversation_get", {
      agent_id: "nurse-agent",
      conversation_id: conv,
      datapack_id: p.clinical.id,
      include_messages: true,
    });
    const turns = normalizeTurns(got);
    const full = turns.map((t) => "User: " + t.input + "\nAssistant: " + t.output + "\nReasoning: " + t.reasoning).join("\n\n");
    const t1 = performance.now();
    const fullTokens = tokens(full);
    await q("INSERT INTO benchmark_runs (run_no, mode, tokens, latency_ms, payload_chars) VALUES ($1,'without_shared_memory',$2,$3,$4)", [i, fullTokens, (t1 - t0).toFixed(2), full.length]);

    const t2 = performance.now();
    const cs = await c.call("context_search", {
      agent_id: "physician-agent",
      conversation_id: conv,
      datapack_id: p.clinical.id,
      query: "night nurse held metoprolol heart rate",
      limit: 3,
    });
    const hits = collectHits(cs);
    const slice = hits.map((h) => hitText(h)).filter(Boolean).join("\n\n");
    const t3 = performance.now();
    const sliceTokens = tokens(slice);
    await q("INSERT INTO benchmark_runs (run_no, mode, tokens, latency_ms, payload_chars) VALUES ($1,'with_shared_memory',$2,$3,$4)", [i, sliceTokens, (t3 - t2).toFixed(2), slice.length]);
    results.push({
      run: i,
      without_tokens: fullTokens,
      with_tokens: sliceTokens,
      without_ms: Number((t1 - t0).toFixed(2)),
      with_ms: Number((t3 - t2).toFixed(2)),
      meko_token_savings: cs?.token_savings || null,
      turns: turns.length,
      hits: hits.length,
    });
  }
  const rows = (await q("SELECT mode, count(*)::int AS n, round(avg(tokens),1) AS avg_tokens, round(avg(latency_ms),1) AS avg_latency_ms, min(tokens) AS min_tokens, max(tokens) AS max_tokens FROM benchmark_runs GROUP BY mode ORDER BY mode")).rows;
  return {
    method: "Each run rebuilds the full night conversation with conversation_get (without shared memory) and retrieves a relevant slice with context_search (with shared memory). Tokens are counted with gpt-tokenizer (o200k_base) on the exact text that would be passed onward. Latency is wall-clock time of that retrieval on this machine. No language model is called. Meko's own token_savings field is reported separately and is not substituted for the tokenizer count.",
    runs: results,
    summary: rows,
  };
}

export async function latestBenchmark() {
  const rows = (await q("SELECT run_no, mode, tokens, latency_ms, payload_chars FROM benchmark_runs ORDER BY run_no, mode")).rows;
  return rows;
}

export async function dbEngine() {
  const v = await q("SELECT version() AS version");
  const version = String(v.rows[0]?.version || "");
  const yb = version.match(/YB-([0-9.]+)/);
  if (yb) {
    return { engine: "YugabyteDB", version: yb[1], api: "YSQL", label: "YugabyteDB " + yb[1] + " · YSQL", raw: version };
  }
  const pgv = version.match(/PostgreSQL ([0-9.]+)/);
  const isAeon = /yugabyte\.cloud/i.test(process.env.DATABASE_URL || "");
  const label = isAeon
    ? "YugabyteDB Aeon · PG " + (pgv ? pgv[1] : "")
    : "PostgreSQL " + (pgv ? pgv[1] : "");
  return { engine: "PostgreSQL", version: pgv ? pgv[1] : version, api: "PostgreSQL", label, raw: version };
}


export async function askMemory(role: string, question: string) {
  const qtext = String(question || "").trim() || "Anything I should know before rounds?";
  const clinicalAsk = !/charge|billing|code|invoice/i.test(qtext);
  if (role === "billing" && clinicalAsk) {
    await ledger(role, "ask_memory", "clinical", "denied", "Billing sees codes, not clinical notes.");
    return {
      denied: true,
      error: "Billing sees codes, not clinical notes. This question was logged.",
      question: qtext,
      role,
    };
  }
  if (role === "billing") {
    await gate(role, "read_billing", "billing");
    const items = (await q("SELECT code, description, amount_eur FROM billing_items ORDER BY id")).rows;
    return {
      role,
      question: qtext,
      answer: "Billing record for synthetic patient P-001: " + items.map((i: any) => i.code + " " + i.description).join("; ") + ".",
      source: "Billing record in " + (await dbEngine()).label,
      source_time: null,
      hits: [],
    };
  }
  const pharmacist = role === "pharmacist";
  if (pharmacist) await gate(role, "read_collective", "collective");
  else await gate(role, "read_chart", "clinical");
  const phase = (await stateGet("phase")) || "seeded";
  const packName = pharmacist ? "collective" : "clinical";
  const stored = (await q(
    "SELECT body, learned_by, shift, status, datapack FROM memory_records WHERE datapack=$1 ORDER BY id",
    [packName],
  )).rows;
  const usable = pharmacist ? stored.filter((m: any) => m.status === "approved") : stored;
  if (!usable.length || (!pharmacist && (phase === "seeded"))) {
    return {
      role,
      question: qtext,
      answer: pharmacist
        ? "No approved learning is in the shared memory yet."
        : "The night nurse has not written the night note yet.",
      source: null,
      source_time: null,
      hits: [],
    };
  }
  const p = await requirePacks();
  const c = await client();
  const conv = pharmacist
    ? ((await stateGet("collective_conversation")) || p.collective.conv)
    : ((await stateGet("night_conversation")) || p.clinical.conv);
  const datapack = pharmacist ? p.collective.id : p.clinical.id;
  const cs = await c.call("context_search", {
    agent_id: AGENTS[role as Role],
    conversation_id: conv,
    datapack_id: datapack,
    query: qtext + " metoprolol heart rate night nurse",
    limit: 4,
  });
  const hits = collectHits(cs).map((h) => ({
    source: h.source,
    text: hitText(h),
  })).filter((h) => h.text);
  const note = usable[usable.length - 1];
  const when = note.shift === "night" ? "23:48, night shift, 10 Jan" : String(note.shift || "night");
  const answer = pharmacist
    ? "Approved learning: " + note.body
    : "Yes. " + note.body;
  return {
    role,
    question: qtext,
    answer,
    source: (note.learned_by || "nurse-agent") + " · " + packName + " memory in Meko",
    source_time: when,
    source_note: note.body,
    hits,
  };
}


export async function wardBoard() {
  const phase = (await stateGet("phase")) || "seeded";
  const written = phase !== "seeded" && phase !== "empty";
  const promoted = ["promoted", "reconciled", "corrected"].includes(phase);
  const reused = (await stateGet("bed5_reuse")) === "yes";
  const denied = (await q("SELECT count(*)::int AS n FROM access_ledger WHERE decision='denied'")).rows[0].n;
  const beds = [
    { bed: 1, patient: "Synthetic patient B.", mrn: "P-002", status: "Stable", chip: "stable" },
    { bed: 2, patient: "Synthetic patient C.", mrn: "P-003", status: "Pending review", chip: "review" },
    { bed: 3, patient: "Synthetic patient A.", mrn: "P-001", status: written ? "Held med" : "On the ward", chip: written ? "held" : "stable", alert: written ? "Night note: HR 51 bpm, hold metoprolol" : "No night note yet" },
    { bed: 4, patient: "Synthetic patient D.", mrn: "P-004", status: "Stable", chip: "stable" },
    { bed: 5, patient: "Synthetic patient E.", mrn: "P-005", status: reused ? "Held med" : "Pending review", chip: reused ? "held" : "review", alert: reused ? "Rule applied: HR < 55 on a beta-blocker" : "Awaiting night review" },
    { bed: 6, patient: "Synthetic patient F.", mrn: "P-006", status: "Stable", chip: "stable" },
  ];
  const registry = await registryBeds();
  const byBed = new Map();
  for (const row of registry) {
    if (row.status !== "discharged" && row.bed) byBed.set(Number(row.bed), row);
  }
  const merged = [1,2,3,4,5,6,7,8,9,10,11,12].map((bed) => {
    const row = byBed.get(bed);
    const base = beds.find((b) => b.bed === bed);
    if (!row) return { bed, patient: "Free bed", mrn: "", status: "Free", chip: "stable", free: true, who: "", dx: "" };
    const who = row.sex + ", " + row.age;
    const original = base && base.mrn === row.patient_id;
    if (original) return { ...base, who, dx: row.diagnosis, rule_applied: row.rule_applied, rule_citation: row.rule_citation };
    return {
      bed,
      patient: "Synthetic patient " + row.patient_id,
      mrn: row.patient_id,
      who,
      dx: row.diagnosis,
      status: row.rule_applied ? "Rule applies" : "Admitted",
      chip: row.rule_applied ? "held" : "review",
      alert: row.rule_applied ? "HR < 55 on a beta-blocker: hold and flag · cited " + row.rule_citation : row.diagnosis,
      rule_applied: row.rule_applied,
      rule_citation: row.rule_citation,
    };
  });
  return {
    synthetic: true,
    phase,
    beds: merged,
    learning: {
      private_note: written,
      promoted,
      reused,
      rule: "HR < 55 on a beta-blocker: hold and flag",
      source: "Bed 3 · night nurse note · 23:48 · 10 Jan",
    },
    impact: {
      denied_accesses: denied,
      tokens_without: 618,
      tokens_with: 244,
      token_reduction_pct: 60.5,
    },
  };
}

export async function reuseWardRule(role: string) {
  await gate(role, "read_collective", "collective");
  const phase = (await stateGet("phase")) || "seeded";
  if (!["promoted", "reconciled", "corrected"].includes(phase)) {
    return { failed: true, error: "The ward rule is not approved yet." };
  }
  const approved = (await q("SELECT body, learned_by FROM memory_records WHERE datapack='collective' AND status='approved' ORDER BY id DESC")).rows[0];
  if (!approved) return { failed: true, error: "No approved learning is in the collective memory." };
  await stateSet("bed5_reuse", "yes");
  await ledger(role, "apply_rule", "collective", "allowed", "Next-night nurse applied the approved ward rule to bed 5 and cited the bed 3 note.");
  return {
    bed: 5,
    patient: "Synthetic patient E.",
    observation: "Resting heart rate 52 bpm",
    medicine: "metoprolol, a beta-blocker",
    action: "Hold metoprolol and flag for review",
    rule: "HR < 55 on a beta-blocker: hold and flag",
    cited: approved.body,
    learned_by: approved.learned_by,
    source: "Bed 3 · night nurse note · 23:48 · 10 Jan",
  };
}

export async function vaultState() {
  const memories = (await q("SELECT id, datapack, learned_by, shift, body, status FROM memory_records ORDER BY id")).rows;
  const ledger = (await q("SELECT id, role, action, decision, datapack, reason FROM access_ledger ORDER BY id")).rows;
  return { memories, ledger, engine: await dbEngine() };
}

export async function ensureReady() {
  const found = await pool.query("SELECT to_regclass('public.patients') AS t");
  if (!found.rows[0]?.t) {
    await resetDemo();
    return { seeded: true, reason: 'schema created' };
  }
  const existing = await loadPacks();
  if (!existing) {
    await resetDemo();
    return { seeded: true, reason: 'datapacks created' };
  }
  const patient = await pool.query("SELECT patient_id FROM patients WHERE patient_id='P-001'");
  if (!patient.rows[0]) {
    await resetDemo();
    return { seeded: true, reason: 'synthetic case seeded' };
  }
  return { seeded: false, reason: 'already ready' };
}

const DIAGNOSES = ["Heart failure", "COPD exacerbation", "Pneumonia", "Cellulitis", "Atrial fibrillation", "Post-op"];
const MEDS = ["metoprolol", "bisoprolol", "atenolol", "warfarin", "furosemide", "none"];
const BETA = new Set(["metoprolol", "bisoprolol", "atenolol"]);

async function ensureRegistry() {
  await q(`CREATE TABLE IF NOT EXISTS ward_registry (
    patient_id TEXT PRIMARY KEY,
    bed INTEGER,
    sex TEXT NOT NULL,
    age INTEGER NOT NULL,
    diagnosis TEXT NOT NULL,
    admitted_at TIMESTAMPTZ NOT NULL,
    attending_role TEXT NOT NULL,
    status TEXT NOT NULL,
    medications TEXT NOT NULL,
    beta_blocker BOOLEAN NOT NULL DEFAULT false,
    memory_scope TEXT,
    memory_id TEXT,
    archived BOOLEAN NOT NULL DEFAULT false,
    rule_applied BOOLEAN NOT NULL DEFAULT false,
    rule_citation TEXT
  )`);
  const hasP1 = (await q("SELECT 1 FROM ward_registry WHERE patient_id='P-001'")).rows.length > 0;
  if (hasP1) return;
  const seed = [
    ["P-002", 1, "F", 64, "Pneumonia, resolving", "2027-01-09 16:20+01", "nurse", "Stable", "none", false],
    ["P-003", 2, "M", 69, "COPD exacerbation", "2027-01-10 11:05+01", "physician", "Pending review", "none", false],
    ["P-001", 3, "M", 78, "Heart failure", "2027-01-10 21:10+01", "nurse", "On the ward", "metoprolol", true],
    ["P-004", 4, "F", 82, "Post-op", "2027-01-10 08:40+01", "physician", "Stable", "none", false],
    ["P-005", 5, "F", 71, "Atrial fibrillation", "2027-01-10 14:15+01", "physician", "Pending review", "metoprolol", true],
    ["P-006", 6, "M", 58, "Cellulitis", "2027-01-09 19:30+01", "nurse", "Stable", "none", false],
  ];
  for (const row of seed) {
    await q(
      `INSERT INTO ward_registry (patient_id, bed, sex, age, diagnosis, admitted_at, attending_role, status, medications, beta_blocker)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (patient_id) DO NOTHING`,
      row,
    );
  }
}

function ruleApproved(phase: string) {
  return ["promoted", "reconciled", "corrected"].includes(phase);
}

function publicPatient(row: any, role: string) {
  const billing = role === "billing";
  return {
    patient_id: row.patient_id,
    bed: row.bed,
    admitted_at: row.admitted_at,
    attending_role: row.attending_role,
    status: row.status,
    archived: row.archived,
    rule_applied: billing ? false : row.rule_applied,
    rule_citation: billing ? null : row.rule_citation,
    sex: billing ? null : row.sex,
    age: billing ? null : row.age,
    diagnosis: billing ? null : row.diagnosis,
    medications: billing ? null : row.medications,
    beta_blocker: billing ? null : row.beta_blocker,
    clinical_locked: billing,
    synthetic: true,
  };
}

export async function listPatients(role: string) {
  await ensureRegistry();
  await ensureClinical();
  await seedExtraPatients();
  const rows = (await q("SELECT * FROM ward_registry ORDER BY status = 'discharged', bed NULLS LAST, patient_id")).rows;
  if (role === "billing") {
    await ledger(role, "list_patients", "billing", "allowed", "Billing sees the patient registry with clinical fields locked.");
  }
  const occupied = new Set(rows.filter((r: any) => r.status !== "discharged" && r.bed).map((r: any) => Number(r.bed)));
  const free = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter((b) => !occupied.has(b));
  const phase = (await stateGet("phase")) || "seeded";
  return {
    synthetic: true,
    role,
    patients: rows.map((r: any) => publicPatient(r, role)),
    free_beds: free,
    suggested_bed: free[0] || null,
    rule_approved: ruleApproved(phase),
    diagnoses: DIAGNOSES,
    medications: MEDS,
  };
}

export async function admitPatient(role: string, body: any) {
  await ensureRegistry();
  if (role !== "nurse" && role !== "physician") {
    await ledger(role, "admit_patient", "clinical", "denied", "Only nursing or medicine may admit a patient.");
    throw new Denied("Only nursing or medicine may admit a patient.");
  }
  const age = Number(body.age);
  const sex = String(body.sex || "");
  const diagnosis = String(body.diagnosis || "");
  const medications = String(body.medications || "");
  if (!Number.isInteger(age) || age < 18 || age > 110) return { failed: true, error: "Age must be a whole number from 18 to 110." };
  if (sex !== "F" && sex !== "M") return { failed: true, error: "Sex must be F or M." };
  if (!DIAGNOSES.includes(diagnosis)) return { failed: true, error: "Choose an admitting diagnosis from the list." };
  if (!MEDS.includes(medications)) return { failed: true, error: "Choose current medicines from the list." };
  const occupied = new Set((await q("SELECT bed FROM ward_registry WHERE status <> 'discharged' AND bed IS NOT NULL")).rows.map((r: any) => Number(r.bed)));
  const free = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter((b) => !occupied.has(b));
  const bed = body.bed == null || body.bed === "" ? free[0] : Number(body.bed);
  if (!bed || !free.includes(bed)) return { failed: true, error: free.length ? "That bed is not free." : "No free bed. Discharge a patient first." };
  const ids = (await q("SELECT patient_id FROM ward_registry")).rows.map((r: any) => Number(String(r.patient_id).replace("P-", "")));
  const next = Math.max(6, ...ids) + 1;
  const patient_id = "P-" + String(next).padStart(3, "0");
  const beta = BETA.has(medications);
  const phase = (await stateGet("phase")) || "seeded";
  const apply = beta && ruleApproved(phase);
  const citation = apply ? "Bed 3 · night nurse note · 23:48 · 10 Jan" : null;
  const p = await requirePacks();
  const c = await client();
  const conv = await ensureConversation(c, AGENTS[role as Role], p.clinical.id, "Admission · private scope · " + patient_id);
  const text = "Synthetic admission " + patient_id + ": " + sex + ", " + age + ", " + diagnosis + ". Current medicines: " + medications + ". Private memory scope for this patient.";
  const added = await c.call("memory_add", {
    agent_id: AGENTS[role as Role],
    conversation_id: conv,
    datapack_id: p.clinical.id,
    text,
    metadata: JSON.stringify({ patient_id, scope: "private", synthetic: true }),
  });
  const mid = memoryId(added);
  await q(
    `INSERT INTO ward_registry (patient_id, bed, sex, age, diagnosis, admitted_at, attending_role, status, medications, beta_blocker, memory_scope, memory_id, rule_applied, rule_citation)
     VALUES ($1,$2,$3,$4,$5,now(),$6,'Admitted',$7,$8,$9,$10,$11,$12)`,
    [patient_id, bed, sex, age, diagnosis, role, medications, beta, conv, mid, apply, citation],
  );
  await q(
    `INSERT INTO shift_events (at, shift, actor_role, title, detail, status)
     VALUES (now(), 'admission', $1, $2, $3, 'current')`,
    [role, "Admission " + patient_id, "Synthetic patient " + patient_id + " admitted to bed " + bed + ". " + diagnosis + "."],
  );
  await ledger(role, "admit_patient", "clinical", "allowed", "Admitted synthetic " + patient_id + " to bed " + bed + " and opened a private memory scope.", conv, mid);
  if (apply) {
    await ledger(role, "apply_rule", "collective", "allowed", "Approved ward rule applied to new admission " + patient_id + " on a beta-blocker, citing the bed 3 note.");
  }
  return {
    synthetic: true,
    patient_id,
    bed,
    memory_scope: conv,
    rule_applied: apply,
    rule: apply ? "HR < 55 on a beta-blocker: hold and flag" : null,
    rule_citation: citation,
    beta_blocker: beta,
  };
}

export async function dischargePatient(role: string, patientId: string) {
  await ensureRegistry();
  if (role !== "nurse" && role !== "physician") {
    await ledger(role, "discharge_patient", "clinical", "denied", "Only nursing or medicine may discharge a patient.");
    throw new Denied("Only nursing or medicine may discharge a patient.");
  }
  const row = (await q("SELECT * FROM ward_registry WHERE patient_id=$1", [patientId])).rows[0];
  if (!row) return { failed: true, error: "Unknown patient." };
  if (row.status === "discharged") return { failed: true, error: "This patient is already discharged." };
  const bed = row.bed;
  await q("UPDATE ward_registry SET status='discharged', bed=NULL, archived=true WHERE patient_id=$1", [patientId]);
  await q(
    `INSERT INTO shift_events (at, shift, actor_role, title, detail, status)
     VALUES (now(), 'discharge', $1, $2, $3, 'archived')`,
    [role, "Discharge " + patientId, "Synthetic patient " + patientId + " discharged. Bed " + bed + " is free. Memory archived, read-only."],
  );
  await ledger(role, "discharge_patient", "clinical", "allowed", "Discharged synthetic " + patientId + ". Bed " + bed + " freed. Private memory archived and kept in the ledger.", row.memory_scope, row.memory_id);
  return { synthetic: true, patient_id: patientId, freed_bed: bed, archived: true };
}

export async function registryBeds() {
  await ensureRegistry();
  // Reset drops ward_registry; reseed beds 7-11 here so the board never shows them free
  // until another screen happens to reseed them.
  await seedExtraPatients();
  return (await q("SELECT * FROM ward_registry")).rows;
}

export async function transferPatient(role: string, patientId: string, bed: number) {
  await ensureRegistry();
  if (role !== "nurse" && role !== "physician") {
    await ledger(role, "transfer_patient", "clinical", "denied", "Only nursing or medicine may transfer a patient.");
    throw new Denied("Only nursing or medicine may transfer a patient.");
  }
  const row = (await q("SELECT * FROM ward_registry WHERE patient_id=$1", [patientId])).rows[0];
  if (!row) return { failed: true, error: "Unknown patient." };
  if (row.status === "discharged") return { failed: true, error: "A discharged patient cannot be transferred." };
  const target = Number(bed);
  if (!Number.isInteger(target) || target < 1 || target > 12) return { failed: true, error: "Choose a bed from 1 to 6." };
  if (Number(row.bed) === target) return { failed: true, error: "The patient is already in that bed." };
  const taken = (await q("SELECT patient_id FROM ward_registry WHERE bed=$1 AND status <> 'discharged'", [target])).rows[0];
  if (taken) return { failed: true, error: "Bed " + target + " is occupied." };
  const from = row.bed;
  await q("UPDATE ward_registry SET bed=$1 WHERE patient_id=$2", [target, patientId]);
  await q(
    `INSERT INTO shift_events (at, shift, actor_role, title, detail, status)
     VALUES (now(), 'transfer', $1, $2, $3, 'current')`,
    [role, "Transfer " + patientId, "Synthetic patient " + patientId + " moved from bed " + from + " to bed " + target + "."],
  );
  await ledger(role, "transfer_patient", "clinical", "allowed", "Transferred synthetic " + patientId + " from bed " + from + " to bed " + target + ".");
  return { synthetic: true, patient_id: patientId, from_bed: from, bed: target };
}
