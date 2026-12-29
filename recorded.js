(function () {
  const nativeFetch = window.fetch.bind(window);
  let trace = null;
  let phase = "seeded";
  let overlay = [];
  let nextId = 1;

  const ready = nativeFetch("./replay.json").then((r) => r.json()).then((data) => {
    trace = data;
    phase = "seeded";
  });

  function lookup(ph, role, method, path) {
    const keys = [
      ph + "|" + role + "|" + method + "|" + path,
      ph + "|*|" + method + "|" + path,
      "*|" + role + "|" + method + "|" + path,
    ];
    for (const k of keys) if (trace.records[k]) return trace.records[k];
    return null;
  }

  function maxLedgerId(rows) {
    return rows.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0);
  }

  const stableIds = new Map();
  let stableSeq = 0;
  function mergedLedger(rows) {
    const base = (rows || []).map((r) => ({ ...r }));
    const have = new Set(base.map((r) => [r.role, r.action, r.decision, r.reason].join("|")));
    const extra = overlay.filter((r) => !have.has([r.role, r.action, r.decision, r.reason].join("|")));
    const merged = base.concat(extra);
    const seen = new Map();
    return merged.map((r) => {
      const sig = [r.role, r.action, r.decision, r.reason].join("|");
      const n = (seen.get(sig) || 0) + 1;
      seen.set(sig, n);
      const key = sig + "#" + n;
      if (!stableIds.has(key)) stableIds.set(key, ++stableSeq);
      return { ...r, id: String(stableIds.get(key)) };
    });
  }

  function addOverlay(role, action, decision, datapack, reason) {
    const base = lookup(phase, role, "GET", "/api/ledger");
    const rows = (base && base.body && base.body.rows) || [];
    nextId = Math.max(nextId, maxLedgerId(rows), maxLedgerId(overlay)) + 1;
    overlay.push({
      id: String(nextId),
      at: new Date().toISOString(),
      role,
      action,
      decision,
      datapack,
      reason: reason || "",
    });
  }

  const gateAction = {
    "/api/chart": ["read_chart", "clinical"],
    "/api/billing": ["read_billing", "billing"],
    "/api/night/record": ["record_night", "clinical"],
    "/api/handover/open": ["open_handover", "clinical"],
    "/api/promote": ["promote", "clinical"],
    "/api/collective": ["read_collective", "collective"],
    "/api/reconcile": ["reconcile", "collective"],
    "/api/correction": ["correction", "clinical"],
    "/api/ledger/export": ["ledger", "governance"],
    "/api/benchmark": ["benchmark", "clinical"],
  };

  function advance(path, role, body) {
    if (!body || body.denied || body.failed || body.already) return;
    if (path === "/api/night/record" && phase === "seeded") phase = "night_recorded";
    else if (path === "/api/handover/open" && phase === "night_recorded") phase = "handover_opened";
    else if (path === "/api/promote" && (phase === "night_recorded" || phase === "handover_opened")) phase = "promoted";
    else if (path === "/api/reconcile" && phase !== "corrected" && phase !== "seeded") phase = "reconciled";
    else if (path === "/api/correction" && phase !== "seeded") phase = "corrected";
  }

  function notePost(path, role, body) {
    const spec = gateAction[path];
    if (!spec) return;
    if (body && body.denied) {
      addOverlay(role, spec[0], "denied", spec[1], body.error || "Denied");
      return;
    }
    if (body && body.failed) return;
    if (path === "/api/night/record" && !body.already) {
      addOverlay(role, "record_night", "allowed", "clinical", "Role nurse is permitted to record_night.");
      addOverlay(role, "memory_add", "allowed", "clinical", "Night learning stored in the clinical datapack.");
    } else if (path === "/api/promote" && !body.already) {
      addOverlay(role, "promote", "allowed", "clinical", "Role physician is permitted to promote.");
      addOverlay(role, "memory_promote", "allowed", "clinical", "Physician promoted the memory inside the clinical datapack and copied the approved text to the collective datapack.");
    } else if (!body.already) {
      addOverlay(role, spec[0], "allowed", spec[1], "Role " + role + " is permitted to " + spec[0] + ".");
    }
  }

  function jsonResponse(status, body) {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }


  const REG_KEY = "vesper-registry-v1";
  const DIAGNOSES = ["Heart failure", "COPD exacerbation", "Pneumonia", "Cellulitis", "Atrial fibrillation", "Post-op"];
  const MEDS = ["metoprolol", "bisoprolol", "atenolol", "warfarin", "furosemide", "none"];
  const BETA = { metoprolol: 1, bisoprolol: 1, atenolol: 1 };
  function seedRegistry() {
    return [
      { patient_id: "P-002", bed: 1, sex: "F", age: 64, diagnosis: "Pneumonia, resolving", admitted_at: "2027-01-09T15:20:00.000Z", attending_role: "nurse", status: "Stable", medications: "none", beta_blocker: false, archived: false, rule_applied: false },
      { patient_id: "P-003", bed: 2, sex: "M", age: 69, diagnosis: "COPD exacerbation", admitted_at: "2027-01-10T10:05:00.000Z", attending_role: "physician", status: "Pending review", medications: "none", beta_blocker: false, archived: false, rule_applied: false },
      { patient_id: "P-001", bed: 3, sex: "M", age: 78, diagnosis: "Heart failure", admitted_at: "2027-01-10T20:10:00.000Z", attending_role: "nurse", status: "On the ward", medications: "metoprolol", beta_blocker: true, archived: false, rule_applied: false },
      { patient_id: "P-004", bed: 4, sex: "F", age: 82, diagnosis: "Post-op", admitted_at: "2027-01-10T07:40:00.000Z", attending_role: "physician", status: "Stable", medications: "none", beta_blocker: false, archived: false, rule_applied: false },
      { patient_id: "P-005", bed: 5, sex: "F", age: 71, diagnosis: "Atrial fibrillation", admitted_at: "2027-01-10T13:15:00.000Z", attending_role: "physician", status: "Pending review", medications: "metoprolol", beta_blocker: true, archived: false, rule_applied: false },
      { patient_id: "P-006", bed: 6, sex: "M", age: 58, diagnosis: "Cellulitis", admitted_at: "2027-01-09T18:30:00.000Z", attending_role: "nurse", status: "Stable", medications: "none", beta_blocker: false, archived: false, rule_applied: false },
      { patient_id: "P-008", bed: 7, sex: "M", age: 73, diagnosis: "Pneumonia", admitted_at: "2027-01-10T17:20:00.000Z", attending_role: "physician", status: "Pending review", medications: "none", beta_blocker: false, archived: false, rule_applied: false },
      { patient_id: "P-009", bed: 8, sex: "F", age: 66, diagnosis: "Heart failure", admitted_at: "2027-01-10T08:10:00.000Z", attending_role: "physician", status: "Stable", medications: "bisoprolol", beta_blocker: true, archived: false, rule_applied: false },
      { patient_id: "P-010", bed: 9, sex: "M", age: 81, diagnosis: "COPD exacerbation", admitted_at: "2027-01-09T21:40:00.000Z", attending_role: "nurse", status: "Pending review", medications: "none", beta_blocker: false, archived: false, rule_applied: false },
      { patient_id: "P-011", bed: 10, sex: "F", age: 59, diagnosis: "Cellulitis", admitted_at: "2027-01-10T14:05:00.000Z", attending_role: "nurse", status: "Stable", medications: "none", beta_blocker: false, archived: false, rule_applied: false },
      { patient_id: "P-012", bed: 11, sex: "M", age: 70, diagnosis: "Atrial fibrillation", admitted_at: "2027-01-10T18:45:00.000Z", attending_role: "physician", status: "Stable", medications: "metoprolol", beta_blocker: true, archived: false, rule_applied: false },
    ];
  }
  function loadRegistry() {
    try {
      const raw = localStorage.getItem(REG_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    const seeded = seedRegistry();
    saveRegistry(seeded);
    return seeded;
  }
  function saveRegistry(rows) {
    localStorage.setItem(REG_KEY, JSON.stringify(rows));
  }
  function freeBeds(rows) {
    const occupied = new Set(rows.filter((r) => r.status !== "discharged" && r.bed).map((r) => Number(r.bed)));
    return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter((b) => !occupied.has(b));
  }
  function approvedPhase() {
    return phase === "promoted" || phase === "reconciled" || phase === "corrected";
  }
  function presentPatient(row, role) {
    const billing = role === "billing";
    return {
      ...row,
      sex: billing ? null : row.sex,
      age: billing ? null : row.age,
      diagnosis: billing ? null : row.diagnosis,
      medications: billing ? null : row.medications,
      beta_blocker: billing ? null : row.beta_blocker,
      rule_applied: billing ? false : row.rule_applied,
      rule_citation: billing ? null : row.rule_citation || null,
      clinical_locked: billing,
      synthetic: true,
    };
  }
  function registryResponse(role) {
    const rows = loadRegistry();
    const free = freeBeds(rows);
    return {
      synthetic: true,
      role,
      patients: rows.map((r) => presentPatient(r, role)),
      free_beds: free,
      suggested_bed: free[0] || null,
      rule_approved: approvedPhase(),
      diagnoses: DIAGNOSES,
      medications: MEDS,
    };
  }
  function applyRegistryToWard(body) {
    const rows = loadRegistry();
    const byBed = new Map();
    rows.forEach((r) => { if (r.status !== "discharged" && r.bed) byBed.set(Number(r.bed), r); });
    body.beds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((bed) => {
      const row = byBed.get(bed);
      const base = (body.beds || []).find((b) => b.bed === bed) || { bed };
      if (!row) return { bed, patient: "Free bed", mrn: "", status: "Free", chip: "stable", free: true, who: "", dx: "" };
      const who = row.sex + ", " + row.age;
      if (base.mrn === row.patient_id) return { ...base, who, dx: row.diagnosis };
      return {
        bed,
        patient: "Synthetic patient " + row.patient_id,
        mrn: row.patient_id,
        who,
        dx: row.diagnosis,
        status: row.rule_applied ? "Rule applies" : "Admitted",
        chip: row.rule_applied ? "held" : "review",
        alert: row.rule_applied ? "HR < 55 on a beta-blocker: hold and flag · cited Bed 3 · night nurse note · 23:48 · 10 Jan" : row.diagnosis,
        rule_applied: row.rule_applied,
      };
    });
    return body;
  }


  const CLIN_KEY = "vesper-clinical-v1";
  function news2(o) {
    const rr = o.rr <= 8 ? 3 : o.rr <= 11 ? 1 : o.rr <= 20 ? 0 : o.rr <= 24 ? 2 : 3;
    let spo2;
    if (o.spo2_scale === 1) spo2 = o.spo2 <= 91 ? 3 : o.spo2 <= 93 ? 2 : o.spo2 <= 95 ? 1 : 0;
    else if (o.spo2 <= 83) spo2 = 3;
    else if (o.spo2 <= 85) spo2 = 2;
    else if (o.spo2 <= 87) spo2 = 1;
    else if (o.spo2 <= 92) spo2 = 0;
    else if (!o.oxygen) spo2 = 0;
    else if (o.spo2 <= 94) spo2 = 1;
    else if (o.spo2 <= 96) spo2 = 2;
    else spo2 = 3;
    const oxygen = o.oxygen ? 2 : 0;
    const sbp = o.sbp <= 90 ? 3 : o.sbp <= 100 ? 2 : o.sbp <= 110 ? 1 : o.sbp <= 219 ? 0 : 3;
    const pulse = o.pulse <= 40 ? 3 : o.pulse <= 50 ? 1 : o.pulse <= 90 ? 0 : o.pulse <= 110 ? 1 : o.pulse <= 130 ? 2 : 3;
    const consciousness = o.consciousness === "A" ? 0 : 3;
    const temp = o.temp <= 35 ? 3 : o.temp <= 36 ? 1 : o.temp <= 38 ? 0 : o.temp <= 39 ? 1 : 2;
    const parts = [rr, spo2, oxygen, sbp, pulse, consciousness, temp];
    const total = parts.reduce((a, b) => a + b, 0);
    const single3 = parts.some((n) => n === 3);
    let risk = "low", colour = "green";
    if (total >= 7) { risk = "high"; colour = "red"; }
    else if (total >= 5) { risk = "medium"; colour = "amber"; }
    else if (single3) { risk = "low-medium"; colour = "amber"; }
    return { total, risk, colour };
  }
  function seedClinical() {
    const raw = [
      ["P-001","2027-01-10T22:40:00.000Z",18,96,1,false,118,51,"A",36.6],
      ["P-001","2027-01-11T00:15:00.000Z",16,96,1,false,116,53,"A",36.5],
      ["P-001","2027-01-11T05:10:00.000Z",16,97,1,false,120,54,"A",36.7],
      ["P-003","2027-01-11T05:05:00.000Z",24,91,2,true,132,96,"A",37.4],
      ["P-008","2027-01-11T04:50:00.000Z",22,94,1,true,108,104,"A",38.2],
      ["P-010","2027-01-11T05:20:00.000Z",20,95,1,false,112,92,"C",37.1],
    ];
    const observations = raw.map((r, i) => {
      const o = { rr: r[2], spo2: r[3], spo2_scale: r[4], oxygen: r[5], sbp: r[6], pulse: r[7], consciousness: r[8], temp: r[9] };
      const s = news2(o);
      return { id: i + 1, patient_id: r[0], observed_at: r[1], ...o, news2: s.total, risk: s.risk, colour: s.colour };
    });
    return {
      observations,
      mar: [
        { id: 1, patient_id: "P-001", drug: "metoprolol", dose: "50 mg", due_at: "2027-01-11T07:00:00.000Z", status: "held", reason: "Resting heart rate 51 bpm, below 55 bpm" },
        { id: 2, patient_id: "P-001", drug: "spironolactone", dose: "25 mg", due_at: "2027-01-11T07:00:00.000Z", status: "scheduled", reason: null },
        { id: 3, patient_id: "P-005", drug: "metoprolol", dose: "25 mg", due_at: "2027-01-11T07:00:00.000Z", status: "scheduled", reason: null },
        { id: 4, patient_id: "P-008", drug: "amoxicillin", dose: "500 mg", due_at: "2027-01-11T05:00:00.000Z", status: "scheduled", reason: null },
      ],
      notes: [
        { id: 1, patient_id: "P-001", kind: "nursing", body: "Night note 23:48: resting heart rate 51 bpm. Hold metoprolol.", author_role: "nurse" },
        { id: 2, patient_id: "P-003", kind: "medical", body: "COPD exacerbation. Target saturations 88–92% on scale 2.", author_role: "physician" },
      ],
      tasks: [
        { id: 1, patient_id: "P-001", title: "Repeat resting heart rate before the morning beta-blocker", due_at: "2027-01-11T06:30:00.000Z", status: "open" },
        { id: 2, patient_id: "P-003", title: "Review oxygen prescription", due_at: "2027-01-11T04:00:00.000Z", status: "open" },
        { id: 3, patient_id: "P-008", title: "Antibiotics due", due_at: "2027-01-11T05:00:00.000Z", status: "open" },
      ],
      rules: [
        { id: 1, rule_text: "HR < 55 on a beta-blocker: hold and flag", source: "Bed 3 · night nurse note · 23:48 · 10 Jan", status: "approved", decided_by: "physician", reused: "Bed 5 next night; new beta-blocker admissions" },
        { id: 2, rule_text: "If NEWS2 is 7 or more, escalate to the medical team now", source: "Proposed from ward observations", status: "proposed", decided_by: null, reused: null },
      ],
    };
  }
  function loadClinical() {
    try { const raw = localStorage.getItem(CLIN_KEY); if (raw) return JSON.parse(raw); } catch {}
    const seeded = seedClinical();
    localStorage.setItem(CLIN_KEY, JSON.stringify(seeded));
    return seeded;
  }
  function saveClinical(data) { localStorage.setItem(CLIN_KEY, JSON.stringify(data)); }

  window.fetch = async function (input, opts) {
    const url = typeof input === "string" ? input : input.url;
    const u = new URL(url, location.href);
    if (!u.pathname.includes("/api/")) return nativeFetch(input, opts);
    await ready;
    const method = ((opts && opts.method) || "GET").toUpperCase();
    let role = u.searchParams.get("role") || "nurse";
    if (opts && opts.body) {
      try { role = JSON.parse(opts.body).role || role; } catch {}
    }
    const apiPath = u.pathname.slice(u.pathname.indexOf("/api/"));
    const why = apiPath === "/api/why" ? "/api/why?id=" + (u.searchParams.get("id") || "") : apiPath;

    if (method === "POST" && apiPath === "/api/reset") {
      localStorage.removeItem(REG_KEY);
      localStorage.removeItem(CLIN_KEY);
      phase = "seeded";
      overlay = [];
      stableIds.clear();
      stableSeq = 0;
      const rec = lookup("*", role, "POST", "/api/reset") || lookup("seeded", "physician", "GET", "/api/state");
      return jsonResponse(200, rec ? rec.body : { phase: "seeded" });
    }


    if (apiPath === "/api/patients" && method === "GET") {
      if (role === "billing") addOverlay(role, "list_patients", "allowed", "billing", "Billing sees the patient registry with clinical fields locked.");
      return jsonResponse(200, registryResponse(role));
    }
    if (apiPath === "/api/patients" && method === "POST") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      if (role !== "nurse" && role !== "physician") {
        addOverlay(role, "admit_patient", "denied", "clinical", "Only nursing or medicine may admit a patient.");
        return jsonResponse(200, { denied: true, error: "Only nursing or medicine may admit a patient." });
      }
      const age = Number(body.age);
      if (!Number.isInteger(age) || age < 18 || age > 110) return jsonResponse(200, { failed: true, error: "Age must be a whole number from 18 to 110." });
      if (body.sex !== "F" && body.sex !== "M") return jsonResponse(200, { failed: true, error: "Sex must be F or M." });
      if (!DIAGNOSES.includes(body.diagnosis)) return jsonResponse(200, { failed: true, error: "Choose an admitting diagnosis from the list." });
      if (!MEDS.includes(body.medications)) return jsonResponse(200, { failed: true, error: "Choose current medicines from the list." });
      const rows = loadRegistry();
      const free = freeBeds(rows);
      const bed = body.bed == null || body.bed === "" ? free[0] : Number(body.bed);
      if (!bed || !free.includes(bed)) return jsonResponse(200, { failed: true, error: free.length ? "That bed is not free." : "No free bed. Discharge a patient first." });
      const next = Math.max(6, ...rows.map((r) => Number(String(r.patient_id).replace("P-", "")))) + 1;
      const patient_id = "P-" + String(next).padStart(3, "0");
      const beta = !!BETA[body.medications];
      const apply = beta && approvedPhase();
      rows.push({
        patient_id, bed, sex: body.sex, age, diagnosis: body.diagnosis,
        admitted_at: new Date().toISOString(), attending_role: role, status: "Admitted",
        medications: body.medications, beta_blocker: beta, archived: false,
        rule_applied: apply,
        rule_citation: apply ? "Bed 3 · night nurse note · 23:48 · 10 Jan" : null,
        memory_scope: "local-private-" + patient_id,
      });
      saveRegistry(rows);
      addOverlay(role, "admit_patient", "allowed", "clinical", "Admitted synthetic " + patient_id + " to bed " + bed + " and opened a private memory scope.");
      if (apply) addOverlay(role, "apply_rule", "allowed", "collective", "Approved ward rule applied to new admission " + patient_id + " on a beta-blocker, citing the bed 3 note.");
      return jsonResponse(200, { synthetic: true, patient_id, bed, rule_applied: apply, rule: apply ? "HR < 55 on a beta-blocker: hold and flag" : null, rule_citation: apply ? "Bed 3 · night nurse note · 23:48 · 10 Jan" : null, beta_blocker: beta });
    }
    const dis = apiPath.match(/^\/api\/patients\/([^/]+)\/discharge$/);
    if (dis && method === "POST") {
      if (role !== "nurse" && role !== "physician") {
        addOverlay(role, "discharge_patient", "denied", "clinical", "Only nursing or medicine may discharge a patient.");
        return jsonResponse(200, { denied: true, error: "Only nursing or medicine may discharge a patient." });
      }
      const rows = loadRegistry();
      const row = rows.find((r) => r.patient_id === decodeURIComponent(dis[1]));
      if (!row) return jsonResponse(200, { failed: true, error: "Unknown patient." });
      if (row.status === "discharged") return jsonResponse(200, { failed: true, error: "This patient is already discharged." });
      const bed = row.bed;
      row.status = "discharged";
      row.bed = null;
      row.archived = true;
      saveRegistry(rows);
      addOverlay(role, "discharge_patient", "allowed", "clinical", "Discharged synthetic " + row.patient_id + ". Bed " + bed + " freed. Private memory archived and kept in the ledger.");
      return jsonResponse(200, { synthetic: true, patient_id: row.patient_id, freed_bed: bed, archived: true });
    }
    const tr = apiPath.match(/^\/api\/patients\/([^/]+)\/transfer$/);
    if (tr && method === "POST") {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      if (role !== "nurse" && role !== "physician") return jsonResponse(200, { denied: true, error: "Only nursing or medicine may transfer a patient." });
      const rows = loadRegistry();
      const row = rows.find((r) => r.patient_id === decodeURIComponent(tr[1]));
      if (!row || row.status === "discharged") return jsonResponse(200, { failed: true, error: "Patient cannot be transferred." });
      const target = Number(body.bed);
      if (!freeBeds(rows).includes(target)) return jsonResponse(200, { failed: true, error: "Bed " + target + " is occupied." });
      const from = row.bed;
      row.bed = target;
      saveRegistry(rows);
      addOverlay(role, "transfer_patient", "allowed", "clinical", "Transferred synthetic " + row.patient_id + " from bed " + from + " to bed " + target + ".");
      return jsonResponse(200, { synthetic: true, patient_id: row.patient_id, from_bed: from, bed: target });
    }


    const PROFILES = {
      "P-001": ["Synthetic M. Soler", "Penicillin — rash", "For resuscitation", "Dr. E. Vance"],
      "P-002": ["Synthetic A. Vidal", "No known allergies", "For resuscitation", "Dr. R. Patel"],
      "P-003": ["Synthetic J. Ferrer", "Aspirin — bronchospasm", "For resuscitation", "Dr. S. Okafor"],
      "P-004": ["Synthetic R. Costa", "Latex — contact dermatitis", "DNACPR", "Dr. E. Vance"],
      "P-005": ["Synthetic L. Navarro", "No known allergies", "For resuscitation", "Dr. E. Vance"],
      "P-006": ["Synthetic P. Gil", "No known allergies", "For resuscitation", "Dr. R. Patel"],
      "P-008": ["Synthetic D. Mora", "Penicillin — anaphylaxis", "For resuscitation", "Dr. S. Okafor"],
      "P-009": ["Synthetic C. Llopis", "No known allergies", "For resuscitation", "Dr. E. Vance"],
      "P-010": ["Synthetic E. Serra", "No known allergies", "DNACPR", "Dr. S. Okafor"],
      "P-011": ["Synthetic N. Orts", "Ibuprofen — urticaria", "For resuscitation", "Dr. R. Patel"],
      "P-012": ["Synthetic T. Beltran", "No known allergies", "For resuscitation", "Dr. E. Vance"],
    };
    const DRUG_META = {
      metoprolol: { route: "PO", frequency: "BD", times: ["08:00", "20:00"] },
      spironolactone: { route: "PO", frequency: "OD", times: ["08:00"] },
      warfarin: { route: "PO", frequency: "OD", times: ["18:00"] },
      salbutamol: { route: "Neb", frequency: "QDS", times: ["06:00", "12:00", "18:00", "22:00"] },
      amoxicillin: { route: "PO", frequency: "TDS", times: ["06:00", "14:00", "22:00"] },
      bisoprolol: { route: "PO", frequency: "OD", times: ["08:00"] },
    };
    function enrichMar(m) {
      const k = String(m.drug || "").toLowerCase().trim();
      const meta = DRUG_META[k] || { route: "PO", frequency: "OD", times: ["08:00"] };
      const isBB = /metoprolol|bisoprolol|atenolol/i.test(k);
      const rule_citation = (m.status === "held" && isBB)
        ? "HR < 55 on a beta-blocker: hold and flag · Cited Bed 3 · night nurse note · 23:48 · 10 Jan"
        : null;
      return { ...m, route: meta.route, frequency: meta.frequency, scheduled_times: meta.times, rule_citation };
    }
    function buildHeader(id) {
      const person = loadRegistry().find((r) => r.patient_id === id) || {};
      const prof = PROFILES[id] || ["Synthetic patient", "No known allergies", "For resuscitation", "Dr. E. Vance"];
      return {
        patient_id: id,
        name: prof[0],
        bed: person.bed ?? null,
        sex: person.sex ?? null,
        age: person.age ?? null,
        diagnosis: person.diagnosis ?? null,
        attending: prof[3],
        consultant: prof[3],
        allergies: prof[1],
        code_status: prof[2],
        status: person.status ?? null,
      };
    }

    if (apiPath === "/api/dashboard") {
      const clin = loadClinical();
      const reg = loadRegistry().filter((r) => r.status !== "discharged" && r.bed);
      const byPid = {};
      reg.forEach((r) => { byPid[r.patient_id] = r; });
      const occupied = reg.length;
      const latest = {};
      clin.observations.forEach((o) => { latest[o.patient_id] = o; });
      const alerts = Object.values(latest)
        .filter((o) => o.news2 >= 5 || o.risk === "low-medium" || o.risk === "medium" || o.risk === "high")
        .sort((a, b) => Number(b.news2) - Number(a.news2))
        .map((o) => {
          const r = byPid[o.patient_id];
          const prof = PROFILES[o.patient_id];
          const trend = o.consciousness && o.consciousness !== "A" ? "New confusion" : Number(o.news2) >= 7 ? "Escalating" : "Monitoring";
          return { ...o, bed: r ? r.bed : null, name: prof ? prof[0] : o.patient_id, diagnosis: r ? r.diagnosis : null, trend };
        });
      const overdueMedRows = clin.mar.filter((m) => m.status === "scheduled" && m.due_at < "2027-01-11T06:00:00.000Z");
      const overdueTaskRows = clin.tasks.filter((t) => t.status === "open" && t.due_at < "2027-01-11T06:00:00.000Z");
      const bedsGrid = Array.from({ length: 12 }, (_, i) => {
        const bed = i + 1;
        const r = reg.find((x) => Number(x.bed) === bed);
        if (!r) return { bed, occupied: false, patient_id: null, name: null, diagnosis: null, news2: null, risk: null, colour: "free" };
        const o = latest[r.patient_id];
        const prof = PROFILES[r.patient_id];
        return {
          bed,
          occupied: true,
          patient_id: r.patient_id,
          name: role === "billing" ? r.patient_id : (prof ? prof[0] : r.patient_id),
          diagnosis: role === "billing" ? null : r.diagnosis,
          news2: role === "billing" ? null : (o ? Number(o.news2) : 0),
          risk: role === "billing" ? null : (o ? o.risk : "low"),
          colour: role === "billing" ? "slate" : (o ? o.colour : "green"),
        };
      });
      return jsonResponse(200, {
        synthetic: true,
        beds: 12,
        occupied,
        free: Math.max(0, 12 - occupied),
        beds_grid: bedsGrid,
        news2_alerts: role === "billing" ? [] : alerts,
        overdue_meds: overdueMedRows.length,
        overdue_meds_list: role === "billing" ? [] : overdueMedRows.map((m) => ({
          ...enrichMar(m),
          bed: byPid[m.patient_id] ? byPid[m.patient_id].bed : null,
          name: PROFILES[m.patient_id] ? PROFILES[m.patient_id][0] : m.patient_id,
        })),
        overdue_tasks: overdueTaskRows.length,
        overdue_tasks_list: role === "billing" ? [] : overdueTaskRows.map((t) => ({
          ...t,
          bed: byPid[t.patient_id] ? byPid[t.patient_id].bed : null,
          name: PROFILES[t.patient_id] ? PROFILES[t.patient_id][0] : t.patient_id,
        })),
        near_misses_prevented: clin.mar.filter((m) => m.status === "held").length,
        recent_rules: role === "billing" ? [] : clin.rules.filter((r) => r.status === "approved"),
      });
    }
    const chart = apiPath.match(/^\/api\/patients\/([^/]+)\/chart$/);
    if (chart && method === "GET") {
      if (role === "billing") return jsonResponse(200, { denied: true, error: "Billing sees codes, not the clinical chart." });
      const id = decodeURIComponent(chart[1]);
      const clin = loadClinical();
      if (role === "ward_manager") return jsonResponse(200, { denied: true, error: "Ward manager sees occupancy and the access ledger, not the clinical chart.", patient_id: id, synthetic: true });
      const header = buildHeader(id);
      return jsonResponse(200, {
        synthetic: true,
        patient_id: id,
        header,
        observations: clin.observations.filter((o) => o.patient_id === id),
        mar: clin.mar.filter((m) => m.patient_id === id).map(enrichMar),
        notes: role === "pharmacist" ? [] : clin.notes.filter((n) => n.patient_id === id),
        tasks: clin.tasks.filter((t) => t.patient_id === id),
        notes_hidden: role === "pharmacist",
      });
    }
    const vit = apiPath.match(/^\/api\/patients\/([^/]+)\/vitals$/);
    if (vit && method === "POST") {
      if (role !== "nurse" && role !== "physician") return jsonResponse(200, { denied: true, error: "Only nursing or medicine records observations." });
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      const o = { rr: Number(body.rr), spo2: Number(body.spo2), spo2_scale: Number(body.spo2_scale) === 2 ? 2 : 1, oxygen: Boolean(body.oxygen), sbp: Number(body.sbp), pulse: Number(body.pulse), consciousness: body.consciousness || "A", temp: Number(body.temp) };
      if (![o.rr, o.spo2, o.sbp, o.pulse, o.temp].every(Number.isFinite)) return jsonResponse(200, { failed: true, error: "Enter all observations." });
      const s = news2(o);
      const clin = loadClinical();
      const row = { id: clin.observations.length + 1, patient_id: decodeURIComponent(vit[1]), observed_at: new Date().toISOString(), ...o, news2: s.total, risk: s.risk, colour: s.colour };
      clin.observations.push(row);
      saveClinical(clin);
      return jsonResponse(200, { synthetic: true, observation: row, news2: s });
    }
    const note = apiPath.match(/^\/api\/patients\/([^/]+)\/notes$/);
    if (note && method === "POST") {
      if (role !== "nurse" && role !== "physician") return jsonResponse(200, { denied: true, error: "Clinical notes are limited to nursing and medicine." });
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      if (String(body.body || "").trim().length < 8) return jsonResponse(200, { failed: true, error: "Write a note of at least 8 characters." });
      const clin = loadClinical();
      const row = { id: clin.notes.length + 1, patient_id: decodeURIComponent(note[1]), kind: body.kind === "medical" ? "medical" : "nursing", body: String(body.body).trim(), author_role: role, at: new Date().toISOString() };
      clin.notes.push(row);
      saveClinical(clin);
      return jsonResponse(200, { synthetic: true, note: row });
    }
    const mar = apiPath.match(/^\/api\/mar\/(\d+)$/);
    if (mar && method === "POST") {
      if (role !== "nurse" && role !== "physician") return jsonResponse(200, { denied: true, error: "Only nursing or medicine records a medicine administration." });
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      if (!["given", "held", "refused"].includes(body.status)) return jsonResponse(200, { failed: true, error: "Choose given, held or refused." });
      if ((body.status === "held" || body.status === "refused") && !String(body.reason || "").trim()) return jsonResponse(200, { failed: true, error: "A hold or refusal needs a reason." });
      const clin = loadClinical();
      const row = clin.mar.find((m) => String(m.id) === mar[1]);
      if (!row) return jsonResponse(200, { failed: true, error: "Unknown dose." });
      row.status = body.status;
      row.reason = body.reason || null;
      saveClinical(clin);
      const approved = clin.rules.some((r) => r.status === "approved" && /beta-blocker/i.test(r.rule_text));
      const rule = body.status === "held" && /metoprolol|bisoprolol|atenolol/i.test(row.drug) ? (approved ? "Ward rule checked: HR < 55 on a beta-blocker: hold and flag. Cited Bed 3 · night nurse note · 23:48 · 10 Jan." : "No approved beta-blocker hold rule is active. Record the clinical reason.") : null;
      return jsonResponse(200, { synthetic: true, id: row.id, status: row.status, rule_check: rule });
    }
    const hand = apiPath.match(/^\/api\/handover\/([^/]+)$/);
    if (hand && method === "GET") {
      if (role === "billing" || role === "ward_manager") return jsonResponse(200, { denied: true, error: "Handover is closed to this role." });
      const id = decodeURIComponent(hand[1]);
      const clin = loadClinical();
      const obs = clin.observations.filter((o) => o.patient_id === id).slice(-1)[0];
      return jsonResponse(200, {
        synthetic: true,
        patient_id: id,
        header: buildHeader(id),
        latest_obs: obs || null,
        illness_severity: obs ? "Latest NEWS2 " + obs.news2 + " (" + obs.risk + ")." : "No observations recorded.",
        patient_summary: clin.notes.filter((n) => n.patient_id === id).map((n) => n.body).join(" ") || "No notes yet.",
        action_list: clin.mar.filter((m) => m.patient_id === id).map((m) => m.drug + " " + m.dose + " · " + m.status + (m.reason ? " · " + m.reason : "")),
        situation_awareness: clin.rules.filter((r) => r.status === "approved").map((r) => r.rule_text + " · source " + r.source),
        synthesis_by_receiver: "Receiver repeats back the hold and the NEWS2 escalation.",
      });
    }
    if (apiPath === "/api/rules/ask" && method === "POST") {
      if (role === "billing") return jsonResponse(200, { denied: true, error: "Ward rules are closed to billing." });
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      const qtext = String(body.question || "").trim();
      if (qtext.length < 3) return jsonResponse(200, { failed: true, error: "Ask a question of at least 3 characters." });
      const words = qtext.toLowerCase().split(/\W+/).filter((w) => w.length > 2);
      const hits = loadClinical().rules.filter((r) => {
        const hay = (r.rule_text + " " + r.source + " " + (r.reused || "") + " " + r.status).toLowerCase();
        return words.some((w) => hay.includes(w));
      });
      if (!hits.length) return jsonResponse(200, { synthetic: true, question: qtext, answer: "No ward rule matches that question.", citations: [] });
      return jsonResponse(200, { synthetic: true, question: qtext, answer: hits.map((r) => r.rule_text + " (" + r.status + ").").join(" "), citations: hits.map((r) => ({ rule: r.rule_text, source: r.source, status: r.status, approved_by: r.decided_by, reused: r.reused })) });
    }
    if (apiPath === "/api/rules" && method === "GET") {
      if (role === "billing") return jsonResponse(200, { denied: true, error: "Ward rules are closed to billing." });
      return jsonResponse(200, { synthetic: true, rules: loadClinical().rules });
    }
    const rule = apiPath.match(/^\/api\/rules\/(\d+)$/);
    if (rule && method === "POST") {
      if (role !== "physician") return jsonResponse(200, { denied: true, error: "Only medicine may approve, reject or retire a ward rule." });
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      const clin = loadClinical();
      const row = clin.rules.find((r) => String(r.id) === rule[1]);
      if (row) { row.status = body.decision; row.decided_by = role; saveClinical(clin); }
      return jsonResponse(200, { synthetic: true, rules: clin.rules });
    }

    const lookupRole = role === "ward_manager" && (apiPath === "/api/ledger" || apiPath === "/api/state" || apiPath === "/api/ward") ? "nurse" : role;
    const rec = lookup(phase, lookupRole, method, why);
    if (!rec) return jsonResponse(200, { failed: true, error: "This recorded demo has no captured response for that action." });
    const body = JSON.parse(JSON.stringify(rec.body));

    if (method === "POST") {
      notePost(apiPath, role, body);
      advance(apiPath, role, body);
    }

    if (method === "GET" && apiPath === "/api/vault") {
      body.ledger = mergedLedger(body.ledger || []);
    }
    if (method === "GET" && apiPath === "/api/ward") applyRegistryToWard(body);
    if (method === "GET" && apiPath === "/api/ledger" && body.rows) {
      body.rows = mergedLedger(body.rows);
    }
    return jsonResponse(rec.status || 200, body);
  };
})();
