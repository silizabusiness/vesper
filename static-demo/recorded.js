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
    return [1, 2, 3, 4, 5, 6].filter((b) => !occupied.has(b));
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
    body.beds = [1, 2, 3, 4, 5, 6].map((bed) => {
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

    const rec = lookup(phase, role, method, why);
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
