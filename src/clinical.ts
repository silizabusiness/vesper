import { pool } from "./engine.ts";
import { scoreNews2, type Obs } from "./news2.ts";

async function q(sql: string, params: unknown[] = []) {
  return pool.query(sql, params);
}

const CLINICAL = new Set(["nurse", "physician"]);

const PROFILE: Record<string, { name: string; allergies: string; code_status: string; consultant: string }> = {
  "P-001": { name: "Synthetic M. Soler", allergies: "Penicillin — rash", code_status: "For resuscitation", consultant: "Dr. E. Vance" },
  "P-002": { name: "Synthetic A. Vidal", allergies: "No known allergies", code_status: "For resuscitation", consultant: "Dr. R. Patel" },
  "P-003": { name: "Synthetic J. Ferrer", allergies: "Aspirin — bronchospasm", code_status: "For resuscitation", consultant: "Dr. S. Okafor" },
  "P-004": { name: "Synthetic R. Costa", allergies: "Latex — contact dermatitis", code_status: "DNACPR", consultant: "Dr. E. Vance" },
  "P-005": { name: "Synthetic L. Navarro", allergies: "No known allergies", code_status: "For resuscitation", consultant: "Dr. E. Vance" },
  "P-006": { name: "Synthetic P. Gil", allergies: "No known allergies", code_status: "For resuscitation", consultant: "Dr. R. Patel" },
  "P-008": { name: "Synthetic D. Mora", allergies: "Penicillin — anaphylaxis", code_status: "For resuscitation", consultant: "Dr. S. Okafor" },
  "P-009": { name: "Synthetic C. Llopis", allergies: "No known allergies", code_status: "For resuscitation", consultant: "Dr. E. Vance" },
  "P-010": { name: "Synthetic E. Serra", allergies: "No known allergies", code_status: "DNACPR", consultant: "Dr. S. Okafor" },
  "P-011": { name: "Synthetic N. Orts", allergies: "Ibuprofen — urticaria", code_status: "For resuscitation", consultant: "Dr. R. Patel" },
  "P-012": { name: "Synthetic T. Beltran", allergies: "No known allergies", code_status: "For resuscitation", consultant: "Dr. E. Vance" },
};

const DRUG_META: Record<string, { route: string; frequency: string; times: string[] }> = {
  metoprolol: { route: "PO", frequency: "BD", times: ["08:00", "20:00"] },
  spironolactone: { route: "PO", frequency: "OD", times: ["08:00"] },
  warfarin: { route: "PO", frequency: "OD", times: ["18:00"] },
  salbutamol: { route: "Neb", frequency: "QDS", times: ["06:00", "12:00", "18:00", "22:00"] },
  amoxicillin: { route: "PO", frequency: "TDS", times: ["06:00", "14:00", "22:00"] },
  bisoprolol: { route: "PO", frequency: "OD", times: ["08:00"] },
};

function enrichMarRow(m: any) {
  const key = String(m.drug || "").toLowerCase().trim();
  const meta = DRUG_META[key] || { route: "PO", frequency: "OD", times: ["08:00"] };
  const isBetaBlocker = /metoprolol|bisoprolol|atenolol/i.test(key);
  const rule_citation = (m.status === "held" && isBetaBlocker)
    ? "HR < 55 on a beta-blocker: hold and flag · Cited Bed 3 · night nurse note · 23:48 · 10 Jan"
    : null;
  return { ...m, route: meta.route, frequency: meta.frequency, scheduled_times: meta.times, rule_citation };
}

async function headerFor(patientId: string) {
  const row = (await q("SELECT patient_id, bed, sex, age, diagnosis, attending_role, status FROM ward_registry WHERE patient_id=$1", [patientId])).rows[0];
  const extra = PROFILE[patientId] || { name: "Synthetic patient", allergies: "No known allergies", code_status: "For resuscitation", consultant: "Dr. E. Vance" };
  return {
    patient_id: patientId,
    name: extra.name,
    bed: row?.bed ?? null,
    sex: row?.sex ?? null,
    age: row?.age ?? null,
    diagnosis: row?.diagnosis ?? null,
    attending: extra.consultant,
    consultant: extra.consultant,
    allergies: extra.allergies,
    code_status: extra.code_status,
    status: row?.status ?? null,
  };
}

async function audit(role: string, action: string, decision: "allowed" | "denied", reason: string) {
  await q(
    `INSERT INTO access_ledger (role, agent_id, datapack, action, decision, reason)
     VALUES ($1,$2,'clinical',$3,$4,$5)`,
    [role, role + "-agent", action, decision, reason],
  );
}

export async function ensureClinical() {
  await q(`CREATE TABLE IF NOT EXISTS ward_obs (
    id BIGSERIAL PRIMARY KEY,
    patient_id TEXT NOT NULL,
    observed_at TIMESTAMPTZ NOT NULL,
    rr INTEGER NOT NULL,
    spo2 INTEGER NOT NULL,
    spo2_scale INTEGER NOT NULL,
    oxygen BOOLEAN NOT NULL,
    sbp INTEGER NOT NULL,
    pulse INTEGER NOT NULL,
    consciousness TEXT NOT NULL,
    temp NUMERIC NOT NULL,
    news2 INTEGER NOT NULL,
    risk TEXT NOT NULL,
    colour TEXT NOT NULL,
    recorded_by TEXT NOT NULL
  )`);
  await q(`CREATE TABLE IF NOT EXISTS ward_mar (
    id BIGSERIAL PRIMARY KEY,
    patient_id TEXT NOT NULL,
    drug TEXT NOT NULL,
    dose TEXT NOT NULL,
    due_at TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL,
    reason TEXT,
    recorded_by TEXT
  )`);
  await q(`CREATE TABLE IF NOT EXISTS ward_notes (
    id BIGSERIAL PRIMARY KEY,
    patient_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    body TEXT NOT NULL,
    author_role TEXT NOT NULL,
    at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await q(`CREATE TABLE IF NOT EXISTS ward_tasks (
    id BIGSERIAL PRIMARY KEY,
    patient_id TEXT NOT NULL,
    title TEXT NOT NULL,
    due_at TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL
  )`);
  await q(`CREATE TABLE IF NOT EXISTS ward_rules (
    id BIGSERIAL PRIMARY KEY,
    rule_text TEXT NOT NULL,
    source TEXT NOT NULL,
    status TEXT NOT NULL,
    decided_by TEXT,
    reused TEXT
  )`);
  const n = (await q("SELECT count(*)::int AS n FROM ward_obs")).rows[0].n;
  if (n > 0) return;
  const obs = [
    ["P-001", "2027-01-10 23:40+01", 18, 96, 1, false, 118, 51, "A", 36.6],
    ["P-001", "2027-01-11 01:15+01", 16, 96, 1, false, 116, 53, "A", 36.5],
    ["P-001", "2027-01-11 06:10+01", 16, 97, 1, false, 120, 54, "A", 36.7],
    ["P-002", "2027-01-11 06:00+01", 18, 95, 1, false, 124, 78, "A", 37.2],
    ["P-003", "2027-01-11 06:05+01", 24, 91, 2, true, 132, 96, "A", 37.4],
    ["P-004", "2027-01-11 06:10+01", 16, 98, 1, false, 122, 74, "A", 36.8],
    ["P-005", "2027-01-11 06:12+01", 18, 96, 1, false, 128, 88, "A", 36.6],
    ["P-006", "2027-01-11 06:15+01", 16, 98, 1, false, 118, 76, "A", 37.8],
    ["P-008", "2027-01-11 05:50+01", 22, 94, 1, true, 108, 104, "A", 38.2],
    ["P-009", "2027-01-11 05:55+01", 14, 97, 1, false, 126, 68, "A", 36.4],
    ["P-010", "2027-01-11 06:20+01", 20, 95, 1, false, 112, 92, "C", 37.1],
    ["P-011", "2027-01-11 06:25+01", 16, 98, 1, false, 130, 70, "A", 36.9],
  ];
  for (const row of obs) {
    const o: Obs = {
      rr: row[2] as number, spo2: row[3] as number, spo2_scale: row[4] as 1 | 2, oxygen: row[5] as boolean,
      sbp: row[6] as number, pulse: row[7] as number, consciousness: row[8] as Obs["consciousness"], temp: row[9] as number,
    };
    const s = scoreNews2(o);
    await q(
      `INSERT INTO ward_obs (patient_id, observed_at, rr, spo2, spo2_scale, oxygen, sbp, pulse, consciousness, temp, news2, risk, colour, recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'nurse')`,
      [row[0], row[1], o.rr, o.spo2, o.spo2_scale, o.oxygen, o.sbp, o.pulse, o.consciousness, o.temp, s.total, s.risk, s.colour],
    );
  }
  await q(`INSERT INTO ward_mar (patient_id, drug, dose, due_at, status, reason) VALUES
    ('P-001','metoprolol','50 mg','2027-01-11 08:00+01','held','Resting heart rate 51 bpm, below 55 bpm'),
    ('P-001','spironolactone','25 mg','2027-01-11 08:00+01','scheduled',null),
    ('P-001','warfarin','3 mg','2027-01-11 18:00+01','scheduled',null),
    ('P-003','salbutamol','2.5 mg nebulised','2027-01-11 06:00+01','given',null),
    ('P-005','metoprolol','25 mg','2027-01-11 08:00+01','scheduled',null),
    ('P-008','amoxicillin','500 mg','2027-01-11 06:00+01','scheduled',null)`);
  await q(`INSERT INTO ward_notes (patient_id, kind, body, author_role, at) VALUES
    ('P-001','nursing','Night note 23:48: resting heart rate 51 bpm. Hold metoprolol.','nurse','2027-01-10 23:48+01'),
    ('P-003','medical','COPD exacerbation. Target saturations 88–92% on scale 2.','physician','2027-01-10 12:10+01')`);
  await q(`INSERT INTO ward_tasks (patient_id, title, due_at, status) VALUES
    ('P-001','Repeat resting heart rate before the morning beta-blocker','2027-01-11 07:30+01','open'),
    ('P-003','Review oxygen prescription','2027-01-11 05:00+01','open'),
    ('P-008','Antibiotics due','2027-01-11 06:00+01','open'),
    ('P-004','Post-op wound check','2027-01-11 10:00+01','open')`);
  await q(`INSERT INTO ward_rules (rule_text, source, status, decided_by, reused) VALUES
    ('HR < 55 on a beta-blocker: hold and flag','Bed 3 · night nurse note · 23:48 · 10 Jan','approved','physician','Bed 5 next night; new beta-blocker admissions'),
    ('If NEWS2 is 7 or more, escalate to the medical team now','Proposed from ward observations','proposed',null,null)`);
}

export async function seedExtraPatients() {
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
    rule_applied BOOLEAN NOT NULL DEFAULT false,
    rule_citation TEXT,
    archived BOOLEAN NOT NULL DEFAULT false
  )`);
  const extra = [
    ["P-008", 7, "M", 73, "Pneumonia", "2027-01-09 19:20+01", "nurse", "admitted", "amoxicillin", false],
    ["P-009", 8, "F", 66, "Heart failure", "2027-01-09 21:05+01", "physician", "admitted", "furosemide", false],
    ["P-010", 9, "M", 81, "COPD exacerbation", "2027-01-10 08:15+01", "nurse", "admitted", "tiotropium", false],
    ["P-011", 10, "F", 59, "Cellulitis", "2027-01-10 11:40+01", "nurse", "admitted", "flucloxacillin", false],
    ["P-012", 11, "M", 70, "Atrial fibrillation", "2027-01-10 15:10+01", "physician", "admitted", "apixaban", false],
  ];
  for (const r of extra) {
    await q(
      `INSERT INTO ward_registry (patient_id, bed, sex, age, diagnosis, admitted_at, attending_role, status, medications, beta_blocker)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (patient_id) DO NOTHING`,
      r,
    );
  }
}

function denyClinical(role: string) {
  return role === "billing";
}

export async function patientChart(role: string, patientId: string) {
  await ensureClinical();
  if (denyClinical(role)) {
    await audit(role, "read_chart", "denied", "Billing sees codes, not clinical observations, medicines or notes.");
    return { denied: true, error: "Billing sees codes, not the clinical chart.", patient_id: patientId, synthetic: true };
  }
  if (role === "ward_manager") {
    await audit(role, "read_chart", "denied", "Ward manager sees occupancy and the access ledger, not the clinical chart.");
    return { denied: true, error: "Ward manager sees occupancy and the access ledger, not the clinical chart.", patient_id: patientId, synthetic: true };
  }
  await audit(role, "read_chart", "allowed", "Opened chart for synthetic " + patientId + ".");
  const obs = (await q("SELECT * FROM ward_obs WHERE patient_id=$1 ORDER BY observed_at", [patientId])).rows;
  const marRaw = (await q("SELECT * FROM ward_mar WHERE patient_id=$1 ORDER BY due_at", [patientId])).rows;
  const mar = marRaw.map(enrichMarRow);
  const notes = role === "pharmacist"
    ? []
    : (await q("SELECT * FROM ward_notes WHERE patient_id=$1 ORDER BY at", [patientId])).rows;
  const tasks = (await q("SELECT * FROM ward_tasks WHERE patient_id=$1 ORDER BY due_at", [patientId])).rows;
  const header = await headerFor(patientId);
  return { synthetic: true, patient_id: patientId, header, observations: obs, mar, notes, tasks, notes_hidden: role === "pharmacist" };
}

export async function recordVitals(role: string, patientId: string, body: any) {
  await ensureClinical();
  if (role !== "nurse" && role !== "physician") {
    await audit(role, "record_vitals", "denied", "Only nursing or medicine records observations.");
    return { denied: true, error: "Only nursing or medicine records observations." };
  }
  const o: Obs = {
    rr: Number(body.rr), spo2: Number(body.spo2), spo2_scale: Number(body.spo2_scale) === 2 ? 2 : 1,
    oxygen: Boolean(body.oxygen), sbp: Number(body.sbp), pulse: Number(body.pulse),
    consciousness: ["A", "C", "V", "P", "U"].includes(body.consciousness) ? body.consciousness : "A",
    temp: Number(body.temp),
  };
  if (![o.rr, o.spo2, o.sbp, o.pulse, o.temp].every((n) => Number.isFinite(n))) return { failed: true, error: "Enter all observations with units: breaths/min, %, mmHg, bpm, °C." };
  const s = scoreNews2(o);
  const row = (await q(
    `INSERT INTO ward_obs (patient_id, observed_at, rr, spo2, spo2_scale, oxygen, sbp, pulse, consciousness, temp, news2, risk, colour, recorded_by)
     VALUES ($1, now(), $2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [patientId, o.rr, o.spo2, o.spo2_scale, o.oxygen, o.sbp, o.pulse, o.consciousness, o.temp, s.total, s.risk, s.colour, role],
  )).rows[0];
  await audit(role, "record_vitals", "allowed", "Recorded observations for synthetic " + patientId + ". NEWS2 " + s.total + ", " + s.risk + ".");
  return { synthetic: true, observation: row, news2: s };
}

export async function updateMar(role: string, id: number, body: any) {
  await ensureClinical();
  if (role !== "nurse" && role !== "physician") {
    await audit(role, "mar_update", "denied", "Only nursing or medicine records a medicine administration.");
    return { denied: true, error: "Only nursing or medicine records a medicine administration." };
  }
  const status = String(body.status || "");
  if (!["given", "held", "refused"].includes(status)) return { failed: true, error: "Choose given, held or refused." };
  if ((status === "held" || status === "refused") && !String(body.reason || "").trim()) return { failed: true, error: "A hold or refusal needs a reason." };
  const row = (await q("SELECT * FROM ward_mar WHERE id=$1", [id])).rows[0];
  if (!row) return { failed: true, error: "Unknown dose." };
  let rule = null;
  if (status === "held" && /metoprolol|bisoprolol|atenolol/i.test(row.drug)) {
    const approved = (await q("SELECT id FROM ward_rules WHERE status='approved' AND rule_text ILIKE '%beta-blocker%' LIMIT 1")).rows[0];
    rule = approved
      ? "Ward rule checked: HR < 55 on a beta-blocker: hold and flag. Cited Bed 3 · night nurse note · 23:48 · 10 Jan."
      : "No approved beta-blocker hold rule is active. Record the clinical reason.";
  }
  await q("UPDATE ward_mar SET status=$1, reason=$2, recorded_by=$3 WHERE id=$4", [status, body.reason || null, role, id]);
  await audit(role, "mar_update", "allowed", "Recorded " + status + " for " + row.drug + " on synthetic " + row.patient_id + ".");
  return { synthetic: true, id, status, rule_check: rule };
}

export async function addNote(role: string, patientId: string, body: any) {
  await ensureClinical();
  if (!CLINICAL.has(role)) {
    await audit(role, "add_note", "denied", "Clinical notes are limited to nursing and medicine.");
    return { denied: true, error: "Clinical notes are limited to nursing and medicine." };
  }
  const text = String(body.body || "").trim();
  if (text.length < 8) return { failed: true, error: "Write a note of at least 8 characters." };
  const kind = body.kind === "medical" ? "medical" : "nursing";
  const row = (await q("INSERT INTO ward_notes (patient_id, kind, body, author_role) VALUES ($1,$2,$3,$4) RETURNING *", [patientId, kind, text, role])).rows[0];
  await audit(role, "add_note", "allowed", "Added a " + kind + " note for synthetic " + patientId + ".");
  return { synthetic: true, note: row };
}

export async function dashboard(role: string) {
  await ensureClinical();
  const regRows = (await q("SELECT patient_id, bed, sex, age, diagnosis, status FROM ward_registry WHERE status <> 'discharged' AND bed IS NOT NULL ORDER BY bed")).rows;
  const byPid = new Map<string, any>();
  for (const r of regRows) byPid.set(r.patient_id, r);
  const latest = (await q(`SELECT DISTINCT ON (patient_id) patient_id, news2, risk, colour, observed_at, rr, spo2, sbp, pulse, consciousness, temp FROM ward_obs ORDER BY patient_id, observed_at DESC`)).rows;
  const obsByPid = new Map<string, any>();
  for (const o of latest) obsByPid.set(o.patient_id, o);

  const alerts = latest
    .filter((r: any) => Number(r.news2) >= 5 || r.risk === "low-medium" || r.risk === "medium" || r.risk === "high")
    .sort((a: any, b: any) => Number(b.news2) - Number(a.news2))
    .map((r: any) => {
      const reg = byPid.get(r.patient_id);
      const prof = PROFILE[r.patient_id];
      const trend = r.consciousness && r.consciousness !== "A"
        ? "New confusion"
        : Number(r.news2) >= 7
          ? "Escalating"
          : "Monitoring";
      return {
        ...r,
        bed: reg?.bed ?? null,
        name: prof?.name ?? r.patient_id,
        diagnosis: reg?.diagnosis ?? null,
        trend,
      };
    });

  const overdueMedRows = (await q("SELECT * FROM ward_mar WHERE status='scheduled' AND due_at < '2027-01-11 07:00+01' ORDER BY due_at")).rows;
  const overdueTaskRows = (await q("SELECT * FROM ward_tasks WHERE status='open' AND due_at < '2027-01-11 07:00+01' ORDER BY due_at")).rows;
  const occupied = regRows.length;
  const held = (await q("SELECT count(*)::int AS n FROM ward_mar WHERE status='held'")).rows[0].n;
  const approvedRules = (await q("SELECT * FROM ward_rules WHERE status='approved' ORDER BY id")).rows;

  const bedsGrid = Array.from({ length: 12 }, (_, i) => {
    const bed = i + 1;
    const reg = regRows.find((r: any) => Number(r.bed) === bed);
    if (!reg) return { bed, occupied: false, patient_id: null, name: null, diagnosis: null, news2: null, risk: null, colour: "free" };
    const o = obsByPid.get(reg.patient_id);
    const prof = PROFILE[reg.patient_id];
    return {
      bed,
      occupied: true,
      patient_id: reg.patient_id,
      name: role === "billing" ? reg.patient_id : (prof?.name ?? reg.patient_id),
      diagnosis: role === "billing" ? null : reg.diagnosis,
      news2: role === "billing" ? null : (o ? Number(o.news2) : 0),
      risk: role === "billing" ? null : (o?.risk ?? "low"),
      colour: role === "billing" ? "slate" : (o?.colour ?? "green"),
    };
  });

  if (role === "billing") await audit(role, "dashboard", "allowed", "Billing opened the ward dashboard without clinical note text.");
  return {
    synthetic: true,
    beds: 12,
    occupied,
    free: Math.max(0, 12 - occupied),
    beds_grid: bedsGrid,
    news2_alerts: role === "billing" ? [] : alerts,
    overdue_meds: overdueMedRows.length,
    overdue_meds_list: role === "billing" ? [] : overdueMedRows.map((m: any) => ({
      ...enrichMarRow(m),
      bed: byPid.get(m.patient_id)?.bed ?? null,
      name: PROFILE[m.patient_id]?.name ?? m.patient_id,
    })),
    overdue_tasks: overdueTaskRows.length,
    overdue_tasks_list: role === "billing" ? [] : overdueTaskRows.map((t: any) => ({
      ...t,
      bed: byPid.get(t.patient_id)?.bed ?? null,
      name: PROFILE[t.patient_id]?.name ?? t.patient_id,
    })),
    near_misses_prevented: held,
    recent_rules: role === "billing" ? [] : approvedRules,
  };
}

export async function listRules(role: string) {
  await ensureClinical();
  if (role === "billing") {
    await audit(role, "read_rules", "denied", "Ward rules are clinical learning and closed to billing.");
    return { denied: true, error: "Ward rules are closed to billing." };
  }
  const rules = (await q("SELECT * FROM ward_rules ORDER BY id")).rows;
  return { synthetic: true, rules };
}

export async function decideRule(role: string, id: number, decision: string) {
  await ensureClinical();
  if (role !== "physician") {
    await audit(role, "decide_rule", "denied", "Only medicine may approve, reject or retire a ward rule.");
    return { denied: true, error: "Only medicine may approve, reject or retire a ward rule." };
  }
  if (!["approved", "rejected", "retired"].includes(decision)) return { failed: true, error: "Choose approve, reject or retire." };
  await q("UPDATE ward_rules SET status=$1, decided_by=$2 WHERE id=$3", [decision, role, id]);
  await audit(role, "decide_rule", "allowed", "Physician set ward rule " + id + " to " + decision + ".");
  const rules = (await q("SELECT * FROM ward_rules ORDER BY id")).rows;
  return { synthetic: true, rules };
}

export async function handoverPack(role: string, patientId: string) {
  await ensureClinical();
  if (role === "billing" || role === "ward_manager") {
    await audit(role, "handover", "denied", "Handover is closed to this role.");
    return { denied: true, error: "Handover is closed to this role." };
  }
  const notes = (await q("SELECT * FROM ward_notes WHERE patient_id=$1 ORDER BY at", [patientId])).rows;
  const obs = (await q("SELECT * FROM ward_obs WHERE patient_id=$1 ORDER BY observed_at DESC LIMIT 1", [patientId])).rows[0] || null;
  const mar = (await q("SELECT * FROM ward_mar WHERE patient_id=$1 ORDER BY due_at", [patientId])).rows;
  const rules = (await q("SELECT * FROM ward_rules WHERE status='approved'")).rows;
  const header = await headerFor(patientId);
  return {
    synthetic: true,
    patient_id: patientId,
    header,
    latest_obs: obs,
    illness_severity: obs ? "Latest NEWS2 " + obs.news2 + " (" + obs.risk + ")." : "No observations recorded.",
    patient_summary: notes.map((n: any) => n.body).join(" ") || "No notes yet.",
    action_list: mar.map((m: any) => m.drug + " " + m.dose + " · " + m.status + (m.reason ? " · " + m.reason : "")),
    situation_awareness: rules.map((r: any) => r.rule_text + " · source " + r.source),
    synthesis_by_receiver: "Receiver repeats back the hold and the NEWS2 escalation.",
  };
}

export async function askRules(role: string, question: string) {
  await ensureClinical();
  if (role === "billing") {
    await audit(role, "ask_rules", "denied", "Ward rules are clinical learning and closed to billing.");
    return { denied: true, error: "Ward rules are closed to billing." };
  }
  const qtext = String(question || "").trim();
  if (qtext.length < 3) return { failed: true, error: "Ask a question of at least 3 characters." };
  const rules = (await q("SELECT * FROM ward_rules ORDER BY id")).rows;
  const words = qtext.toLowerCase().split(/\W+/).filter((w) => w.length > 2);
  const hits = rules.filter((r: any) => {
    const hay = (r.rule_text + " " + r.source + " " + (r.reused || "") + " " + r.status).toLowerCase();
    return words.some((w) => hay.includes(w));
  });
  await audit(role, "ask_rules", "allowed", "Asked the ward memory: " + qtext.slice(0, 80));
  if (!hits.length) {
    return { synthetic: true, question: qtext, answer: "No ward rule matches that question.", citations: [] };
  }
  return {
    synthetic: true,
    question: qtext,
    answer: hits.map((r: any) => r.rule_text + " (" + r.status + ").").join(" "),
    citations: hits.map((r: any) => ({ rule: r.rule_text, source: r.source, status: r.status, approved_by: r.decided_by, reused: r.reused })),
  };
}
