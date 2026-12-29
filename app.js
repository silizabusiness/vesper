import { createVault } from "./vault.js";
const state = { role: "nurse", data: null, view: "handover" };
const roleLabel = { nurse: "Night nurse", physician: "Day physician", pharmacist: "Pharmacist", billing: "Billing", ward_manager: "Ward manager" };
window.vesperSetRole = (next) => { state.role = next; };
window.vesperRole = () => state.role;

const $ = (id) => document.getElementById(id);

async function api(path, opts = {}) {
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (data && data.denied) {
    const err = new Error(data.error || "Denied");
    err.status = 403;
    err.data = data;
    throw err;
  }
  if (data && data.failed) {
    const err = new Error(data.error || "Request failed");
    err.status = 400;
    err.data = data;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(data.error || "Request failed");
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function post(path, extra = {}) {
  return api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role: state.role, ...extra }) });
}

function setStatus(text, kind) {
  const el = $("status");
  el.textContent = text || "";
  el.className = "status" + (kind ? " " + kind : "");
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function actionsFor(role) {
  const common = [
    ["chart", "Open clinical chart", ""],
    ["billing", "Open billing record", ""],
  ];
  const map = {
    nurse: [
      ["night", "Record night hold", "amber"],
      ["handover", "Open handover", ""],
      ["promote", "Attempt promotion", ""],
      ["collective", "Read approved learning", ""],
      ["correct", "Record next-night correction", ""],
      ...common,
    ],
    physician: [
      ["handover", "Open handover", "amber"],
      ["promote", "Approve and promote", "amber"],
      ["collective", "Read approved learning", ""],
      ["reconcile", "Run reconciliation", ""],
      ...common,
    ],
    pharmacist: [
      ["collective", "Read approved learning", "amber"],
      ["reconcile", "Run reconciliation", "amber"],
      ["promote", "Attempt promotion", ""],
      ...common,
    ],
    billing: [
      ["billing", "Open billing record", "amber"],
      ["chart", "Request clinical chart", "danger"],
      ["promote", "Attempt promotion", ""],
      ["collective", "Request approved learning", ""],
    ],
  };
  return map[role];
}

function renderActions() {
  $("actingRole").textContent = roleLabel[state.role];
  $("actions").innerHTML = actionsFor(state.role).map(([id, label, cls]) =>
    '<button class="btn ' + cls + '" data-act="' + id + '" type="button">' + label + "</button>"
  ).join("");
}

function phaseCopy(phase) {
  const map = {
    empty: ["The case is not seeded", "Reset the demo to load the synthetic ward."],
    seeded: ["Night shift is open", "The nurse can record the metoprolol hold as a clinical memory."],
    night_recorded: ["Night learning is stored", "The day physician can open the handover and recall who learned it."],
    handover_opened: ["Handover recalled", "Medicine can approve the learning and promote it."],
    promoted: ["Learning approved", "Pharmacy can read the approved learning without the clinical chart."],
    reconciled: ["Reconciliation complete", "Conflicts and missing INR are on the record. The next night can correct an earlier hold."],
    corrected: ["Later correction stands", "The earlier hold is superseded by the next-night heart rate."],
  };
  return map[phase] || ["Handover", ""];
}

function renderPatient(data) {
  const p = data.patient;
  $("patientName").textContent = p ? p.patient_id : "—";
  $("patientMeta").textContent = p ? p.ward + " · " + p.display_name : "No patient loaded";
  if (data.role === "billing") {
    $("vitals").innerHTML = '<p class="muted">Clinical observations are hidden for billing.</p>';
    $("meds").innerHTML = '<p class="muted">Open the billing record to see the allowed items.</p>';
  } else {
  $("vitals").innerHTML = (data.observations || []).map((o) =>
    '<div class="vital ' + (o.status === "superseded" ? "superseded" : "") + '"><span>' + esc(o.kind.replace("_", " ")) + " · " + esc(o.shift.replace("_", " ")) + '</span><b>' + esc(o.value) + " " + esc(o.unit) + "</b></div>"
  ).join("");
  $("meds").innerHTML = '<div class="med"><span>Allergies</span><b>No known allergies (synthetic)</b></div>' + (data.medications || []).map((m) =>
    '<div class="med"><span>' + esc(m.drug) + " · " + esc(m.dose) + '</span><b class="' + (m.status === "held" ? "held" : "") + '">' + esc(m.status) + "</b></div>"
  ).join("");
  }
  const [title, lead] = phaseCopy(data.phase);
  $("phaseTitle").textContent = title;
  $("phaseLead").textContent = lead;
  const order = ["night", "day", "next_night"];
  const labels = { night: "Night · 10 Jan", day: "Day · 11 Jan", next_night: "Next night · 11 Jan" };
  const reached = new Set((data.events || []).map((e) => e.shift));
  $("shiftRail").innerHTML = order.map((s) =>
    '<div class="shift ' + (reached.has(s) ? "done" : "") + '"><b>' + labels[s] + "</b>" + ([...new Set((data.events || []).filter((e) => e.shift === s).map((e) => e.title))].map(esc).join(" · ") || "Not yet") + "</div>"
  ).join("");
  const sel = $("whySelect");
  const current = sel.value;
  sel.innerHTML = (data.decisions || []).map((d) =>
    '<option value="' + d.id + '">#' + d.id + " · " + esc(d.decision) + "</option>"
  ).join("") || '<option value="">No decision yet</option>';
  if ([...sel.options].some((o) => o.value === current)) sel.value = current;
}

async function refresh() {
  state.data = await api("/api/state?role=" + encodeURIComponent(state.role));
  renderPatient(state.data);
  renderActions();
  if (state.data.engine && $("dbBadge")) $("dbBadge").textContent = state.data.engine.label;
  await syncVault("refresh");
  if (typeof renderAccessChart === "function") { await renderAccessChart(); await renderAudit(); }
}

function showResult(html) { $("result").innerHTML = html; }

function summarize(text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  const sentence = clean.split(/(?<=[.])\s/)[0] || clean;
  return sentence.length > 140 ? sentence.slice(0, 137) + "…" : sentence;
}

function hitsHtml(hits) {
  if (!hits || !hits.length) return '<p class="muted">No retrieval hits.</p>';
  return hits.map((h) => {
    const text = String(h.text || "");
    const long = text.length > 180 || text.includes("Document:");
    const head = '<span class="pill">' + esc(h.source) + (h.learned_by ? " · learned by " + esc(h.learned_by) : "") + "</span>";
    if (!long) return '<div class="hit">' + head + "<p>" + esc(text) + "</p></div>";
    return '<details class="hit"><summary>' + head + " " + esc(summarize(text)) + "</summary><p>" + esc(text) + "</p></details>";
  }).join("");
}

async function runAction(act) {
  setStatus("Working…");
  try {
    if (act === "night") {
      const r = await post("/api/night/record");
      showResult('<span class="pill">Stored in clinical memory</span><h2>Metoprolol held</h2><p>' + esc(r.memory || r.decision?.decision) + '</p><p class="muted">Learned by ' + esc(r.learned_by || "nurse-agent") + "</p>");
      setStatus(r.already ? "The night hold was already recorded." : "Night learning saved in Meko.", "good");
    } else if (act === "handover") {
      const r = await post("/api/handover/open");
      showResult('<span class="pill">Recalled · learned by ' + esc(r.learned_by) + '</span><h2>Day handover · I-PASS</h2><ol class="ipass"><li><b>Illness severity:</b> stable synthetic ward patient; resting heart rate was below the hold threshold overnight.</li><li><b>Patient summary:</b> P-001, ward 4B. Metoprolol, spironolactone and warfarin. No known allergies.</li><li><b>Action list:</b> ' + esc(r.memory?.body || "") + '</li><li><b>Situation awareness:</b> potassium and a missing INR still need pharmacy review.</li><li><b>Synthesis by receiver:</b> the day physician sees the night learning without re-entering it.</li></ol>' + hitsHtml(r.hits));
      setStatus("Handover recalled from shared context.", "good");
    } else if (act === "promote") {
      const r = await post("/api/promote");
      showResult('<span class="pill">Promoted</span><h2>Approved learning</h2><p>' + esc(r.text) + '</p><p class="muted">Learned by ' + esc(r.learned_by) + " · approved by " + esc(r.approved_by) + "</p>");
      setStatus(r.already ? "Already promoted." : "Promoted and shared with the collective datapack.", "good");
    } else if (act === "collective") {
      const r = await post("/api/collective");
      const body = (r.approved || []).map((m) => "<p>" + esc(m.body) + "</p><p class=\"muted\">Learned by " + esc(m.learned_by) + "</p>").join("") || "<p>" + esc(r.note || "Nothing approved yet.") + "</p>";
      showResult('<span class="pill">Collective datapack</span><h2>Approved learning</h2>' + body + hitsHtml(r.hits));
      setStatus("Collective memory read.", "good");
    } else if (act === "reconcile") {
      const r = await post("/api/reconcile");
      showResult('<span class="pill">Reconciliation</span><h2>Conflicts and gaps</h2>' + (r.findings || []).map((f) =>
        '<div class="finding"><span class="pill">' + esc(f.type) + "</span><p><b>" + esc(f.title) + "</b></p><p>" + esc(f.detail) + "</p><p class=\"muted\">Rule: " + esc(f.rule) + "</p></div>"
      ).join("") + '<p class="muted">Guideline cited from the knowledge base: ' + (r.guideline_cited ? "yes" : "not confirmed") + "</p>");
      setStatus("Reconciliation finished.", "good");
    } else if (act === "chart") {
      const r = await post("/api/chart");
      showResult('<span class="pill">Clinical chart</span><h2>Allowed</h2>' + (r.notes || []).map((n) => "<p>" + esc(n.author_role) + ": " + esc(n.body) + "</p>").join(""));
      setStatus("Clinical chart opened.", "good");
    } else if (act === "billing") {
      const r = await post("/api/billing");
      showResult('<span class="pill">Billing</span><h2>Billing record</h2>' + (r.items || []).map((i) => "<p>" + esc(i.code) + " · " + esc(i.description) + " · €" + esc(i.amount_eur) + "</p>").join(""));
      setStatus("Billing record opened.", "good");
    } else if (act === "correct") {
      const r = await post("/api/correction");
      showResult('<span class="pill">Next night</span><h2>Correction</h2><p>' + esc(r.memory || "The correction was already recorded.") + "</p>");
      setStatus(r.already ? "Correction already recorded." : "Earlier hold superseded.", "good");
    }
    await refresh();
    await syncVault(true);
    const live = {
      night: "Night nurse wrote the metoprolol hold into clinical memory.",
      handover: "Day physician recalled what the night nurse learned.",
      promote: "Day physician approved the learning and sent it through the promotion gate.",
      collective: "This role read the approved learning from the collective chamber.",
      reconcile: "Reconciliation compared the chart with the approved learning.",
      chart: "Clinical chart opened for a role allowed to see it.",
      billing: "Billing opened the billing record, the only record this role may see.",
      correct: "The next night recorded a correction. The earlier hold stays in the ledger.",
    };
    if (live[act]) caption(live[act]);
  } catch (e) {
    if (e.status === 403) {
      showResult('<span class="pill denied">Denied</span><h2>Access refused</h2><p>' + esc(e.message) + '</p><p class="muted">The denial is written to the access ledger before any clinical context is returned.</p>');
      setStatus("Denied and logged.", "bad");
      caption("Blocked. " + (roleLabel[state.role] || state.role) + " was refused, and the denial is in the access ledger.");
      await refresh();
      await syncVault(true);
    } else {
      showResult('<span class="pill denied">Error</span><p>' + esc(e.message) + "</p>");
      setStatus(e.message, "bad");
    }
  }
}

async function loadTimeline() {
  try {
    const r = await api("/api/timeline?role=" + encodeURIComponent(state.role));
    $("timeline").innerHTML = (r.events || []).map((e) =>
      '<div class="event ' + (e.status === "superseded" ? "superseded" : "") + '"><span class="pill">' + esc(e.shift.replace("_", " ")) + " · " + esc(e.actor_role) + " · " + esc(e.status) + "</span><p><b>" + esc(e.title) + "</b></p><p>" + esc(e.detail) + "</p></div>"
    ).join("") + "<h2 style=\"margin-top:22px\">Memories</h2>" + (r.memories || []).map((m) =>
      '<div class="event"><span class="pill">' + esc(m.datapack) + " · " + esc(m.status) + " · learned by " + esc(m.learned_by) + "</span><p>" + esc(m.body) + "</p></div>"
    ).join("");
  } catch (e) {
    $("timeline").innerHTML = '<p class="status bad">' + esc(e.message) + "</p>";
  }
}

async function loadWhy() {
  const id = $("whySelect").value;
  if (!id) { $("why").innerHTML = '<p class="muted">Record a decision first.</p>'; return; }
  try {
    const r = await api("/api/why?role=" + encodeURIComponent(state.role) + "&id=" + encodeURIComponent(id));
    $("why").innerHTML = '<div class="trace"><div>' + (r.reconstruction || []).map((s) =>
      '<div class="step"><span class="pill">' + esc(s.step) + "</span><p>" + esc(s.text) + "</p></div>"
    ).join("") + '</div><div><p class="kicker">Conversation turns</p>' + (r.turns || []).map((t) =>
      '<div class="step"><p><b>' + esc(t.input) + "</b></p><p>" + esc(t.output) + '</p><p class="muted">' + esc(t.reasoning) + "</p></div>"
    ).join("") + "</div></div>";
  } catch (e) {
    $("why").innerHTML = '<p class="status bad">' + esc(e.message) + "</p>";
  }
}

async function loadLedger() {
  try {
    const r = await api("/api/ledger?role=" + encodeURIComponent(state.role));
    window.vesperLedgerRows = r.rows || [];
    renderLedgerRows();
    if (r.artifacts?.length) $("artifactNote").textContent = "Last artifact hash: " + r.artifacts[0].content_hash;
  } catch (e) {
    $("ledger").innerHTML = '<p class="status bad">' + esc(e.message) + "</p>";
  }
}

async function exportLedger() {
  try {
    const r = await post("/api/ledger/export");
    $("artifactNote").textContent = "Artifact " + r.content_hash + " · read back matches: " + (r.read_back_matches ? "yes" : "no");
    await loadLedger();
  } catch (e) {
    $("artifactNote").textContent = e.message;
  }
}

async function runBench() {
  $("bench").innerHTML = '<p class="muted">Running five real retrievals…</p>';
  try {
    const r = await post("/api/benchmark", { runs: 5 });
    const summary = r.summary || [];
    const maxTok = Math.max(1, ...summary.map((s) => Number(s.avg_tokens)));
    $("bench").innerHTML = '<div class="bars">' + summary.map((s) => {
      const label = s.mode === "with_shared_memory" ? "With shared memory" : "Without shared memory";
      const w = Math.round((Number(s.avg_tokens) / maxTok) * 100);
      return '<div class="bar-row"><span>' + label + '</span><div class="bar"><i style="width:' + w + '%"></i></div><b>' + esc(s.avg_tokens) + " tok</b></div>" +
        '<div class="bar-row"><span>Latency</span><span class="muted">' + esc(s.avg_latency_ms) + " ms average · " + esc(s.n) + " runs</span><span></span></div>";
    }).join("") + "</div>" +
      "<table><thead><tr><th>Run</th><th>Without tokens</th><th>With tokens</th><th>Without ms</th><th>With ms</th><th>Turns</th><th>Hits</th></tr></thead><tbody>" +
      (r.runs || []).map((x) => "<tr><td>" + x.run + "</td><td>" + x.without_tokens + "</td><td>" + x.with_tokens + "</td><td>" + x.without_ms + "</td><td>" + x.with_ms + "</td><td>" + x.turns + "</td><td>" + x.hits + "</td></tr>").join("") +
      "</tbody></table><p class=\"method\">" + esc(r.method) + "</p>";
  } catch (e) {
    $("bench").innerHTML = '<p class="status bad">' + esc(e.message) + "</p>";
  }
}

document.querySelectorAll(".role").forEach((b) => b.addEventListener("click", async () => {
  state.role = b.dataset.role;
  document.querySelectorAll(".role").forEach((x) => x.classList.toggle("on", x === b));
  await refresh();
  setStatus("Acting as " + roleLabel[state.role] + ".");
}));

document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", async () => {
  state.view = b.dataset.view;
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("on", x === b));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("on", v.id === "view-" + state.view));
  if (state.view === "timeline") await loadTimeline();
  if (state.view === "why") await refresh().then(loadWhy);
  if (state.view === "ledger") await loadLedger();
}));

$("actions").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-act]");
  if (btn) runAction(btn.dataset.act);
});

$("resetBtn").addEventListener("click", async () => {
  setStatus("Resetting the synthetic case…");
  try {
    lastLedgerId = 0;
    if (vault) vault.clearEvent();
    await post("/api/reset");
    showResult('<p class="muted">Synthetic case restored. Not for clinical use.</p>');
    setStatus("Demo reset.", "good");
    caption("The synthetic ward was reset. The night note has not been written.");
    setStory("reset");
    learnStage = 0; billingDenied = false; pulseBed = 0;
    await refresh();
    await renderBoard();
    if (typeof window.vesperToast === "function") window.vesperToast("Demo reset to initial Ward 4B state.");
  } catch (e) {
    setStatus(e.message, "bad");
  }
});

$("timelineBtn").addEventListener("click", loadTimeline);
$("whyBtn").addEventListener("click", loadWhy);
$("ledgerBtn").addEventListener("click", loadLedger);
$("exportBtn").addEventListener("click", exportLedger);
$("benchBtn").addEventListener("click", runBench);

document.querySelector('.role[data-role="nurse"]')?.classList.add("on");
refresh().catch((e) => setStatus(e.message, "bad"));

let vault = null;
let lastLedgerId = 0;
try {
  vault = createVault(document.getElementById("vaultCanvas"), document.getElementById("vaultLabels"));
} catch (e) {
  document.getElementById("vaultCaption").textContent = "The 3D vault could not start: " + e.message;
}

async function syncVault(animate) {
  if (!vault) return;
  const data = await api("/api/vault");
  vault.sync(data.memories || []);
  const rows = data.ledger || [];
  const fresh = rows.filter((r) => Number(r.id) > lastLedgerId);
  if (animate !== true) {
    if (animate === false || lastLedgerId === 0) {
      if (rows.length) lastLedgerId = Math.max(...rows.map((r) => Number(r.id)));
    }
    return;
  }
  if (rows.length) lastLedgerId = Math.max(lastLedgerId, ...rows.map((r) => Number(r.id)));
  for (const row of fresh) {
    const who = roleLabel[row.role] || row.role;
    if (row.decision === "denied") {
      document.getElementById("vaultCaption").textContent = "DENIED · ledger #" + row.id + " · " + who + " was stopped at the clinical glass.";
      await vault.animateBlocked(row.role, row.id, row.action);
    } else if (row.action === "memory_add" && row.decision === "allowed") {
      document.getElementById("vaultCaption").textContent = who + " · wrote clinical memory. Ledger entry #" + row.id + ".";
      await vault.animateWrite(row.role);
    } else if (row.action === "memory_promote" && row.decision === "allowed") {
      document.getElementById("vaultCaption").textContent = who + " · promoted through the gate into the collective chamber. Ledger entry #" + row.id + ".";
      await vault.animatePromote(row.role);
    } else if (row.action === "read_billing" && row.decision === "allowed") {
      document.getElementById("vaultCaption").textContent = who + " · opened the billing record only. Ledger entry #" + row.id + ".";
    } else if (row.action === "read_chart" && row.decision === "allowed") {
      document.getElementById("vaultCaption").textContent = who + " · opened the clinical chart. Ledger entry #" + row.id + ".";
    } else if (row.action === "read_collective" && row.decision === "allowed") {
      document.getElementById("vaultCaption").textContent = who + " · read collective only. Ledger entry #" + row.id + ".";
      await vault.animateCollectiveRead(row.role);
    }
  }
}


document.body.classList.add("enter");

function setRole(role) {
  state.role = role;
  document.querySelectorAll(".role").forEach((x) => x.classList.toggle("on", x.dataset.role === role));
}


const storyCopy = {
  idle: "Press Play to follow the night note through the shift.",
  reset: "The ward starts fresh. The night note has not been written.",
  night: "Night 23:48. The nurse writes: heart rate 51 bpm, hold metoprolol.",
  day: "Day shift. The doctor opens the patient and the night note is already there.",
  nurseTry: "The nurse cannot approve her own note. Only the doctor can.",
  approved: "The doctor approves the night note, so pharmacy may see the medicine change.",
  pharmacy: "Pharmacy sees the approved medicine change, not the clinical notes.",
  billing: "Billing tries to open the chart. Access denied, and it is logged.",
  receipt: "Billing can open the charge record: ward stay and the potassium panel.",
  done: "Done. The day doctor knew the night note. Pharmacy saw only the approved change. Billing was refused.",
};

function setVerdict(who, text, kind) {
  const card = document.querySelector('.who[data-who="' + who + '"]');
  if (!card) return;
  const v = card.querySelector("[data-verdict]");
  if (!v) return;
  v.textContent = text;
  v.className = "verdict" + (kind ? " " + kind : "");
}

function markBeats(active, done) {
  document.querySelectorAll("#storyStrip li").forEach((li) => {
    const beat = li.dataset.beat;
    li.classList.toggle("on", beat === active);
    li.classList.toggle("done", done.includes(beat));
    const mark = li.querySelector(".beat-mark");
    if (!mark) return;
    if (beat === "billing" && done.includes("billing")) mark.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
    else if (done.includes(beat) || beat === active) mark.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
    else mark.innerHTML = "";
  });
}

function flyNote(fromBeat, toBeat) {
  const note = document.getElementById("noteFly");
  const story = document.getElementById("wardStory");
  const from = document.querySelector('#storyStrip li[data-beat="' + fromBeat + '"]');
  const to = document.querySelector('#storyStrip li[data-beat="' + toBeat + '"]');
  if (!note || !story || !from || !to) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const base = story.getBoundingClientRect();
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  note.hidden = false;
  note.style.transition = "none";
  note.style.left = (a.left - base.left + 28) + "px";
  note.style.top = (a.top - base.top + 8) + "px";
  note.getBoundingClientRect();
  note.style.transition = "left 700ms ease, top 700ms ease, opacity 700ms ease";
  note.style.left = (b.left - base.left + 28) + "px";
  note.style.top = (b.top - base.top + 8) + "px";
  window.setTimeout(() => { note.hidden = true; }, 780);
}

function setStory(step) {
  const story = document.getElementById("wardStory");
  if (!story) return;
  story.dataset.step = step;
  if (typeof updateClock === "function") updateClock();
  const stakesCard = document.getElementById("stakesCard");
  if (stakesCard && typeof renderStakes === "function") renderStakes(stakesCard.dataset.mode || "with");
  const live = document.getElementById("storyLive");
  if (live) live.textContent = storyCopy[step] || storyCopy.idle;
  const chartNote = document.getElementById("chartNote");
  const met = document.getElementById("metoprololState");
  const doctorNote = document.getElementById("doctorNote");
  const written = !["idle", "reset"].includes(step);
  if (chartNote) chartNote.textContent = written ? "Night note: heart rate 51 bpm, hold metoprolol." : "Night note not written yet.";
  if (met) met.textContent = written ? "Held overnight" : "On the list";
  if (doctorNote) doctorNote.textContent = written ? "Night note is already here: hold metoprolol." : "The night note is not here yet.";
  ["nurse", "physician", "pharmacist", "billing"].forEach((who) => setVerdict(who, "", ""));
  document.querySelectorAll(".who").forEach((c) => c.classList.remove("active"));
  const outcome = document.getElementById("outcomeCard");
  if (step === "idle" || step === "reset") {
    markBeats("", []);
    if (outcome) outcome.hidden = true;
  } else if (step === "night") {
    markBeats("night", ["night"]);
    setVerdict("nurse", "Written", "ok");
    document.querySelector('.who[data-who="nurse"]').classList.add("active");
  } else if (step === "day" || step === "nurseTry") {
    markBeats("day", ["night", "day"]);
    setVerdict("nurse", "Written", "ok");
    setVerdict("physician", "Already there", "ok");
    document.querySelector('.who[data-who="physician"]').classList.add("active");
    if (step === "day") flyNote("night", "day");
  } else if (step === "approved") {
    markBeats("day", ["night", "day"]);
    setVerdict("physician", "Approved", "ok");
    document.querySelector('.who[data-who="physician"]').classList.add("active");
  } else if (step === "pharmacy") {
    markBeats("pharmacy", ["night", "day", "pharmacy"]);
    setVerdict("physician", "Approved", "ok");
    setVerdict("pharmacist", "Change only", "ok");
    document.querySelector('.who[data-who="pharmacist"]').classList.add("active");
    flyNote("day", "pharmacy");
  } else if (step === "billing" || step === "receipt" || step === "done") {
    markBeats("billing", ["night", "day", "pharmacy", "billing"]);
    setVerdict("pharmacist", "Change only", "ok");
    setVerdict("billing", "Denied", "no");
    document.querySelector('.who[data-who="billing"]').classList.add("active");
    if (step === "billing") flyNote("pharmacy", "billing");
  }
}

function caption(text) {
  const el = $("storyCaption");
  if (el) el.textContent = text;
  const pin = $("stepPin");
  if (pin) {
    pin.hidden = !text;
    pin.textContent = text || "";
  }
}

function boardPause(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function playHandover() {
  const btn = $("playBtn");
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  const outcomeStart = $("outcomeCard");
  if (outcomeStart) outcomeStart.hidden = true;
  const steps = [
    ["nurse", null, "1/8 · Reset the synthetic ward. The vault starts empty."],
    ["nurse", "night", "2/8 · Night nurse writes the metoprolol hold into clinical memory."],
    ["physician", "handover", "3/8 · Day physician opens the handover and recalls what the night nurse learned."],
    ["nurse", "promote", "4/8 · Night nurse tries to promote. Only medicine may approve, so the attempt is denied."],
    ["physician", "promote", "5/8 · Day physician approves the learning and sends it through the promotion gate."],
    ["pharmacist", "collective", "6/8 · Pharmacist reads the approved learning from the collective chamber only."],
    ["billing", "chart", "7/8 · Billing requests the clinical chart and is stopped at the clinical glass."],
    ["billing", "billing", "8/8 · Billing opens the billing record, the only record this role may see."],
  ];
  try {
    for (const [role, act, text] of steps) {
      setRole(role);
      caption(text);
      if (!act) {
        lastLedgerId = 0;
        if (vault) vault.clearEvent();
        await post("/api/reset");
        await refresh();
      } else {
        await refresh();
        await runAction(act);
      }
      caption(text);
      const storyStep = !act ? "reset" : act === "night" ? "night" : act === "handover" ? "day" : (role === "nurse" && act === "promote") ? "nurseTry" : act === "promote" ? "approved" : act === "collective" ? "pharmacy" : act === "chart" ? "billing" : "receipt";
      setStory(storyStep);
      await boardPause(1600);
    }
    caption("Done. The day doctor knew the night note. Pharmacy saw only the approved change. Billing was refused.");
    setStory("done");
    const outcome = $("outcomeCard");
    if (outcome) {
      outcome.hidden = false;
      const cap = document.querySelector(".vault-event") || document.getElementById("vaultCaption");
      const m = cap && /ledger #(\d+)/.exec(cap.textContent || "");
      const line = outcome.querySelector("p:last-child span");
      if (line) line.textContent = m ? ("Billing denied, logged #" + m[1]) : "Billing denied, logged in the access ledger";
    }
  } catch (e) {
    caption(e.message || "The handover could not finish.");
  } finally {
    btn.disabled = false;
  }
}

if ($("playBtn")) $("playBtn").addEventListener("click", playHandover);


document.querySelectorAll(".panel-switch button").forEach((btn) => {
  btn.addEventListener("click", () => {
    const stage = document.querySelector(".stage");
    if (stage) stage.dataset.panel = btn.dataset.panel;
    document.querySelectorAll(".panel-switch button").forEach((b) => b.classList.toggle("on", b === btn));
  });
});

const resetFoot = document.querySelector("[data-reset-foot]");
if (resetFoot) resetFoot.addEventListener("click", () => document.getElementById("resetBtn").click());
const dbFoot = document.querySelector("[data-db-foot]");
const dbBadge = document.getElementById("dbBadge");
if (dbFoot && dbBadge) {
  const syncDb = () => { dbFoot.textContent = dbBadge.textContent; };
  syncDb();
  new MutationObserver(syncDb).observe(dbBadge, { childList: true, characterData: true, subtree: true });
}


const viewReasons = {
  nurse: "Nurse sees the full chart and writes the night note.",
  physician: "Doctor sees the full chart, including the night note.",
  pharmacist: "Pharmacist sees medicines, potassium, and approved learning, not the clinical notes.",
  billing: "Billing sees codes, not clinical notes.",
};

function lockRow(label) {
  return '<div class="access-row locked"><span>' + esc(label) + '</span><b><svg class="lucide lock-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg> Locked</b></div>';
}
function openRow(label, value) {
  return '<div class="access-row"><span>' + esc(label) + '</span><b>' + esc(value) + '</b></div>';
}

async function renderAccessChart() {
  const box = $("accessChart");
  const reason = $("roleReason");
  if (!box) return;
  if (reason) reason.textContent = viewReasons[state.role] || "";
  document.querySelectorAll("#viewAs button").forEach((b) => b.classList.toggle("on", b.dataset.role === state.role));
  const data = state.data || {};
  const phase = data.phase || "seeded";
  const written = currentMoment() !== "22:00";
  const note = written ? "23:48 · Hold metoprolol. Resting heart rate 51 bpm." : "Not written yet.";
  const rows = [];
  rows.push(openRow("Patient", "Synthetic patient A. · MRN P-001 · Ward 4B"));
  if (state.role === "billing") {
    rows.push(lockRow("Heart rate"));
    rows.push(lockRow("Medicines"));
    rows.push(lockRow("Night note"));
    rows.push(lockRow("Potassium"));
    rows.push(openRow("SYN-WARD-4B", "Ward stay, synthetic charge code"));
    rows.push(openRow("SYN-LAB-K", "Potassium panel, synthetic charge code"));
  } else if (state.role === "pharmacist") {
    const k = visibleObservations(data.observations, currentMoment()).find((o) => o.kind === "potassium");
    rows.push(lockRow("Heart rate"));
    (data.medications || []).forEach((m) => rows.push(openRow(m.drug + " · " + m.dose, m.drug === "metoprolol" && currentMoment() === "22:00" ? "active" : m.status)));
    rows.push(k ? openRow("Potassium", k.value + " " + k.unit) : lockRow("Potassium"));
    rows.push(lockRow("Night note"));
    const approved = (data.memories || []).filter((m) => m.datapack === "collective");
    rows.push(approved.length ? openRow("Approved learning", approved[0].body) : openRow("Approved learning", "Not approved yet."));
  } else {
    visibleObservations(data.observations, currentMoment()).forEach((o) => rows.push(openRow(o.kind.replace("_", " ") + " · " + obsTime(o.observed_at), o.value + " " + o.unit)));
    if (currentMoment() === "22:00") rows.push(openRow("Observations", "No overnight readings yet"));
    (data.medications || []).forEach((m) => rows.push(openRow(m.drug + " · " + m.dose, m.drug === "metoprolol" && currentMoment() === "22:00" ? "active" : m.status)));
    rows.push(openRow("Night note", note));
  }
  box.innerHTML = rows.join("");
  updateClock();
}

function renderStakes(mode) {
  const card = $("stakesCard");
  if (!card) return;
  card.dataset.mode = mode;
  document.querySelectorAll("#stakesToggle button").forEach((b) => b.classList.toggle("on", b.dataset.stakes === mode));
  const moment = currentMoment();
  if (moment === "22:00") {
    card.innerHTML = '<p class="stakes-title">Now 22:00, before the night note.</p><p>Metoprolol is still active. The night note has not been written yet.</p><p>The comparison between a lost note and a kept note starts after 23:48.</p>';
    updateClock();
    return;
  }
  if (moment === "23:48") {
    card.innerHTML = '<p class="stakes-title">Now 23:48. The night note is written.</p><p>Night nurse: resting heart rate 51 bpm, hold metoprolol.</p><p>The day handover has not happened yet.</p>';
    updateClock();
    return;
  }
  if (mode === "without") {
    card.innerHTML = '<p class="stakes-title">Without Vesper, the night note is lost at handover.</p><p>The night nurse held metoprolol at 23:48 because the resting heart rate was 51 bpm, below the 55 bpm hold threshold.</p><p class="near-miss"><svg class="lucide" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg><span><b>Near miss:</b> the day team is about to give metoprolol 50 mg, and the hold is not on the handover they received.</span></p>';
  } else {
    card.innerHTML = '<p class="stakes-title">With Vesper, the night hold is on the chart at handover.</p><p>Night note, 23:48: resting heart rate 51 bpm. Metoprolol held.</p><p>Day handover: the day team sees the hold before the morning dose.</p>';
  }
}

async function renderAudit() {
  const box = $("auditTable");
  if (!box) return;
  try {
    const r = await api("/api/ledger?role=" + encodeURIComponent(state.role));
    const rows = r.rows || [];
    if (!rows.length) {
      box.innerHTML = '<p class="muted">No access recorded yet.</p>';
      return;
    }
    box.innerHTML = '<table class="audit"><thead><tr><th>Time</th><th>Who</th><th>What</th><th>Result</th></tr></thead><tbody>' +
      rows.slice().reverse().slice(0, 12).map((row) => {
        const when = row.at ? new Date(row.at).toLocaleString("en-GB", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short", timeZone: "Europe/Madrid" }) : "—";
        const who = roleLabel[row.role] || row.role;
        const labels = { read_chart: "Opened clinical chart", read_billing: "Opened billing record", record_night: "Recorded night note", memory_add: "Stored night note", open_handover: "Opened handover", promote: "Approved learning", memory_promote: "Shared approved learning", read_collective: "Read approved learning", ask_memory: "Asked the memory", reset: "Reset demo", ledger: "Opened access ledger", reconcile: "Medication review", correction: "Recorded correction" };
        const what = labels[row.action] || String(row.action || "").replace(/_/g, " ");
        const denied = row.decision === "denied";
        const result = '<span class="badge-result ' + (denied ? "denied" : "allowed") + '">' + (denied ? "Denied" : "Allowed") + "</span>";
        return '<tr><td>' + esc(when) + '</td><td>' + esc(who) + '</td><td>' + esc(what) + '</td><td>' + result + "</td></tr>";
      }).join("") + "</tbody></table>";
  } catch (e) {
    box.innerHTML = '<p class="status bad">' + esc(e.message) + "</p>";
  }
}

async function askMemory(question) {
  const box = $("askAnswer");
  if (!box) return;
  box.hidden = false;
  box.className = "ask-answer";
  box.textContent = "Checking the shared memory…";
  try {
    const r = await post("/api/ask", { question });
    box.innerHTML = "<p><b>" + esc(r.answer || "") + "</b></p>" +
      (r.source_note ? "<p>Source note: " + esc(r.source_note) + "</p>" : "") +
      (r.source ? "<p class=\"muted\">" + esc(r.source) + (r.source_time ? " · " + esc(r.source_time) : "") + "</p>" : "");
  } catch (e) {
    const msg = (e.data && e.data.error) || e.message;
    box.className = "ask-answer denied";
    box.innerHTML = "<p><b>Access denied.</b> " + esc(msg) + "</p><p class=\"muted\">The denial is written to the access ledger.</p>";
  }
  await renderAudit();
}

function wireProductTools() {
  const view = $("viewAs");
  if (view) view.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-role]");
    if (!btn) return;
    setRole(btn.dataset.role);
    await refresh();
    await renderAccessChart();
    await renderAudit();
    const input = $("askInput");
    if (input) input.value = state.role === "billing" ? "What clinical notes are on this chart?" : "Anything I should know before rounds?";
  });
  const stakes = $("stakesToggle");
  if (stakes) stakes.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-stakes]");
    if (btn) renderStakes(btn.dataset.stakes);
  });
  const form = $("askForm");
  if (form) form.addEventListener("submit", async (e) => {
    e.preventDefault();
    await askMemory($("askInput").value);
  });
  renderStakes("with");
}
wireProductTools();

function currentMoment() {
  const phase = (state.data && state.data.phase) || "seeded";
  const step = (document.getElementById("wardStory") || {}).dataset?.step || "idle";
  if (step === "night") return "23:48";
  if (["day", "nurseTry", "approved", "pharmacy", "billing", "receipt", "done"].includes(step)) return "07:00";
  if (phase === "seeded" || phase === "empty" || step === "reset") return "22:00";
  if (phase === "night_recorded") return "23:48";
  return "07:00";
}

function obsTime(iso) {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });
}

function visibleObservations(list, moment) {
  return (list || []).filter((o) => {
    const hm = obsTime(o.observed_at);
    if (moment === "22:00") return false;
    if (moment === "23:48") return hm <= "23:48" && String(o.observed_at).startsWith("2027-01-10");
    return o.shift !== "next_night";
  });
}

function updateClock() {
  const el = document.getElementById("nowClock");
  if (!el) return;
  const m = currentMoment();
  const label = m === "22:00" ? "Now: 22:00 · before the night note" : m === "23:48" ? "Now: 23:48 · night note written" : "Now: 07:00 · day handover";
  el.textContent = label;
  el.dataset.moment = m;
}

function wireDemoTabs() {
  const tabs = document.getElementById("demoTabs");
  if (!tabs) return;
  const root = document.getElementById("view-handover");
  tabs.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-tab]");
    if (!btn) return;
    root.dataset.demoTab = btn.dataset.tab;
    tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === btn));
  });
  root.dataset.demoTab = "handover";
}
wireDemoTabs();


let boardOpen = false;
let learnStage = 0;
let selectedBed = 3;
let activeAgent = "";
let billingDenied = false;
let pulseBed = 0;
let playToken = 0;

const bedProfile = {
  1: { who: "F, 64", dx: "Pneumonia, resolving", mrn: "P-002" },
  2: { who: "M, 69", dx: "COPD", mrn: "P-003" },
  3: { who: "M, 78", dx: "Heart failure", mrn: "P-001" },
  4: { who: "F, 82", dx: "Post-op day 2", mrn: "P-004" },
  5: { who: "F, 71", dx: "AF on metoprolol", mrn: "P-005" },
  6: { who: "M, 58", dx: "Cellulitis", mrn: "P-006" },
};

const iconAlert = '<svg class="lucide" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';
const iconClock = '<svg class="lucide" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>';
const iconCheck = '<svg class="lucide" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

function chipClass(chip) {
  return "bed-chip " + (chip || "stable");
}
function chipIcon(chip) {
  if (chip === "held") return iconAlert;
  if (chip === "review") return iconClock;
  return iconCheck;
}

function setAgent(name) {
  activeAgent = name;
  document.querySelectorAll("#agentRow [data-agent]").forEach((el) => {
    el.classList.toggle("on", el.dataset.agent === name);
  });
}

function animateImpact(near, denied, tokensWith, tokensWithout, pct) {
  const strip = document.getElementById("impactStrip");
  if (!strip) return;
  strip.hidden = false;
  const bits = [];
  if (near > 0) bits.push('<span><b>' + near + '</b> near-miss' + (near === 1 ? '' : 'es') + ' flagged</span>');
  bits.push('<span><b>' + tokensWith + '</b> vs <b>' + tokensWithout + '</b> context tokens (−' + pct + '%)</span>');
  if (denied > 0) bits.push('<span><b>' + denied + '</b> denied access' + (denied === 1 ? '' : 'es') + ' logged</span>');
  strip.innerHTML = bits.join('');
  strip.classList.remove('rise');
  void strip.offsetWidth;
  strip.classList.add('rise');
}

async function renderBoard() {
  const board = document.getElementById("wardBoard");
  if (!board) return;
  const data = await api("/api/ward");
  const grid = document.getElementById("bedGrid");
  const beds = data.beds || [];
  if (learnStage < 3) {
    const b5 = beds.find((b) => b.bed === 5);
    if (b5 && b5.status === "Held med") {
      b5.status = "Pending review";
      b5.chip = "review";
      b5.alert = "Awaiting night review";
    }
  }
  if (learnStage < 1) {
    const b3 = beds.find((b) => b.bed === 3);
    if (b3) {
      b3.status = "Stable";
      b3.chip = "stable";
      b3.alert = "No night note yet";
    }
  }
  const occCount = beds.filter((b) => !b.free).length;
  const sbBed = document.getElementById("sbBedCount");
  if (sbBed) sbBed.textContent = occCount + "/" + beds.length;

  grid.innerHTML = beds.map((b) => {
    const p = b.free ? { who: "", dx: "Free bed", mrn: "" } : (b.who ? { who: b.who, dx: b.dx, mrn: b.mrn } : (bedProfile[b.bed] || { who: "", dx: b.patient, mrn: b.mrn }));
    const pulse = pulseBed === b.bed ? " pulse" : "";
    const freeCls = b.free ? " free-bed" : "";
    return '<button type="button" class="bed' + pulse + freeCls + '" data-bed="' + b.bed + '" data-mrn="' + esc(p.mrn || "") + '" data-free="' + (b.free ? "1" : "0") + '">' +
      '<div class="bed-top"><span class="bed-num">Bed ' + b.bed + '</span><span class="bed-mrn">' + (b.free ? "Available" : esc(p.mrn)) + '</span></div>' +
      '<div class="bed-dx">' + esc(p.dx || "Admitted") + '</div>' +
      (p.who ? '<div class="bed-who">' + esc(p.who) + ' · synthetic</div>' : '<div class="bed-who">Click to admit patient</div>') +
      '<span class="' + chipClass(b.chip) + '">' + chipIcon(b.chip) + esc(b.status) + '</span>' +
      (b.alert ? '<div class="bed-alert">' + esc(b.alert) + '</div>' : '') +
    '</button>';
  }).join("");

  const imp = data.impact || {};
  let denied = 0;
  try {
    const led = await api("/api/ledger");
    const rows = led.rows || led.ledger || [];
    if (Array.isArray(rows)) denied = rows.filter((r) => r.decision === "denied").length;
  } catch {}
  if (billingDenied && denied < 1) denied = 1;
  const near = (learnStage >= 1 ? 1 : 0) + (learnStage >= 3 ? 1 : 0);
  const strip = document.getElementById("impactStrip");
  if (strip) {
    if (learnStage === 0 && !billingDenied) {
      strip.hidden = true;
      strip.innerHTML = "";
    } else {
      animateImpact(near, denied, imp.tokens_with, imp.tokens_without, imp.token_reduction_pct);
    }
  }

  document.querySelectorAll("#learnSteps li").forEach((li) => {
    const k = li.dataset.learn;
    const on = k === "private" ? learnStage >= 1 : k === "approved" ? learnStage >= 2 : k === "billing" ? billingDenied : learnStage >= 3;
    li.classList.toggle("done", !!on);
  });
  document.querySelectorAll("#agentRail .agent-pill").forEach((el) => {
    const map = { night: "nurse", rounds: "physician", pharmacy: "pharmacist", billing: "billing" };
    const mapped = map[activeAgent] || activeAgent;
    el.classList.toggle("on", !!mapped && el.dataset.agent === mapped);
  });
  const card = document.getElementById("ruleCard");
  if (card) card.hidden = learnStage < 3;
  const btn = document.getElementById("learnBtn");
  if (btn && !btn.disabled) {
    const lbl = btn.querySelector("span");
    const txt = learnStage >= 3 ? "Play one night on Ward 4B again" : "Play one night on Ward 4B";
    if (lbl) lbl.textContent = txt; else btn.textContent = txt;
  }
}

function showBoard(show) {
  boardOpen = show;
  if (typeof window.vesperNavigate === "function") {
    window.vesperNavigate(show ? "board" : "handover");
  }
}

function openBed(bedNo, mrn, isFree) {
  selectedBed = bedNo;
  if (isFree) {
    openAdmitModal(bedNo);
    return;
  }
  const targetId = mrn || (bedProfile[bedNo] && bedProfile[bedNo].mrn) || "P-001";
  if (typeof window.vesperOpenChart === "function") {
    window.vesperOpenChart(targetId, "summary");
  }
}

async function playNight() {
  const btn = document.getElementById("learnBtn");
  const token = ++playToken;
  if (btn) {
    btn.disabled = true;
    const lbl = btn.querySelector("span");
    if (lbl) lbl.textContent = "Playing one night on Ward 4B…";
  }
  const cite = document.getElementById("learnCite");
  try {
    learnStage = 0;
    billingDenied = false;
    pulseBed = 0;
    setAgent("");
    await post("/api/reset");
    setRole("nurse");
    await renderBoard();
    await boardPause(450);
    if (token !== playToken) return;

    await post("/api/night/record");
    learnStage = 1;
    pulseBed = 3;
    setAgent("nurse");
    await renderBoard();
    await boardPause(1200);
    if (token !== playToken) return;

    setRole("billing");
    try {
      await post("/api/chart");
    } catch (e) {
      if (!(e.data && e.data.denied)) throw e;
      billingDenied = true;
    }
    setAgent("billing");
    await renderBoard();
    await boardPause(1000);
    if (token !== playToken) return;

    setRole("physician");
    await post("/api/handover/open");
    await post("/api/promote");
    learnStage = 2;
    pulseBed = 0;
    setAgent("physician");
    await renderBoard();
    await boardPause(1000);
    if (token !== playToken) return;

    setRole("pharmacist");
    try { await post("/api/collective"); } catch {}
    setAgent("pharmacist");
    await renderBoard();
    await boardPause(900);
    if (token !== playToken) return;

    setRole("nurse");
    await post("/api/ward/reuse");
    learnStage = 3;
    pulseBed = 5;
    setAgent("nurse");
    await renderBoard();
    await refresh();
    toast("One night complete: Bed 3 rule approved, Billing blocked, Bed 5 flagged.");
  } catch (e) {
    if (cite) {
      cite.hidden = false;
      cite.textContent = e.message;
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      const lbl = btn.querySelector("span");
      const txt = learnStage >= 3 ? "Play one night on Ward 4B again" : "Play one night on Ward 4B";
      if (lbl) lbl.textContent = txt; else btn.textContent = txt;
    }
  }
}

function wireBoard() {
  const grid = document.getElementById("bedGrid");
  if (!grid) return;
  grid.addEventListener("click", (e) => {
    const bed = e.target.closest("button[data-bed]");
    if (!bed) return;
    openBed(Number(bed.dataset.bed), bed.dataset.mrn, bed.dataset.free === "1");
  });
  document.getElementById("viewSourceNote")?.addEventListener("click", () => {
    if (typeof window.vesperOpenChart === "function") window.vesperOpenChart("P-001", "notes");
  });
  document.getElementById("learnBtn")?.addEventListener("click", () => { playNight(); });
  renderBoard().catch((e) => {
    const g = document.getElementById("bedGrid");
    if (g) g.innerHTML = '<p class="form-error">' + esc(e.message) + '</p>';
  });
}
wireBoard();

let dischargeId = null;
let transferId = null;
let patientCache = [];

const PATIENT_NAMES = {
  "P-001": ["Synthetic M. Soler", "Dr. E. Vance"],
  "P-002": ["Synthetic A. Vidal", "Dr. R. Patel"],
  "P-003": ["Synthetic J. Ferrer", "Dr. S. Okafor"],
  "P-004": ["Synthetic R. Costa", "Dr. E. Vance"],
  "P-005": ["Synthetic L. Navarro", "Dr. E. Vance"],
  "P-006": ["Synthetic P. Gil", "Dr. R. Patel"],
  "P-008": ["Synthetic D. Mora", "Dr. S. Okafor"],
  "P-009": ["Synthetic C. Llopis", "Dr. E. Vance"],
  "P-010": ["Synthetic E. Serra", "Dr. S. Okafor"],
  "P-011": ["Synthetic N. Orts", "Dr. R. Patel"],
  "P-012": ["Synthetic T. Beltran", "Dr. E. Vance"],
};

function toast(text) {
  if (typeof window.vesperToast === "function") {
    window.vesperToast(text);
    return;
  }
  const el = document.getElementById("toast");
  if (!el) return;
  el.hidden = false;
  el.textContent = text;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, 3600);
}

function fmtWhen(v) {
  if (typeof window.fmtClinicalDate === "function") return window.fmtClinicalDate(v);
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function locked(v) {
  return v == null || v === "" ? '<span class="locked-field">Locked</span>' : esc(v);
}

async function openAdmitModal(preselectBed) {
  const err = document.getElementById("admitError");
  if (err) err.hidden = true;
  const data = await api("/api/patients?role=" + encodeURIComponent(state.role));
  const sel = document.getElementById("admitBed");
  const free = data.free_beds || [];
  sel.innerHTML = free.length
    ? free.map((b) => '<option value="' + b + '"' + (b === preselectBed ? ' selected' : '') + '>Bed ' + b + (b === data.suggested_bed ? " · suggested" : "") + "</option>").join("")
    : '<option value="">No free bed</option>';
  document.getElementById("admitDialog").showModal();
}

async function loadPatients() {
  const list = document.getElementById("patientList");
  if (!list) return;
  list.innerHTML = '<div style="padding:18px"><p class="muted">Loading patients…</p></div>';
  try {
    const data = await api("/api/patients?role=" + encodeURIComponent(state.role));
    patientCache = data.patients || [];
    renderPatients(data);
  } catch (e) {
    list.innerHTML = '<div style="padding:18px"><p class="form-error">' + esc(e.message) + '</p></div>';
  }
}

function renderPatients() {
  const q = (document.getElementById("patientSearch")?.value || "").trim().toLowerCase();
  const filter = document.getElementById("patientFilter")?.value || "all";
  const rows = patientCache.filter((p) => {
    if (filter === "admitted" && p.status === "discharged") return false;
    if (filter === "discharged" && p.status !== "discharged") return false;
    if (!q) return true;
    const pname = (PATIENT_NAMES[p.patient_id] && PATIENT_NAMES[p.patient_id][0]) || "";
    const hay = [p.bed, p.patient_id, pname, p.diagnosis, p.status].join(" ").toLowerCase();
    return hay.includes(q);
  });
  const empty = document.getElementById("patientEmpty");
  if (empty) empty.hidden = rows.length > 0;
  const list = document.getElementById("patientList");
  if (!rows.length) {
    list.innerHTML = "";
    return;
  }
  const canWrite = state.role === "nurse" || state.role === "physician";

  const desktop = '<div class="table-wrap resp-cards"><table class="data-table"><thead><tr><th>Bed</th><th>Patient</th><th>Age / Sex</th><th>Diagnosis</th><th>Admitted</th><th>Consultant</th><th>Status</th><th></th></tr></thead><tbody>' +
    rows.map((p) => {
      const info = PATIENT_NAMES[p.patient_id] || ["Synthetic patient", "Dr. E. Vance"];
      const sexage = p.clinical_locked ? locked(null) : '<span class="mono">' + esc((p.age ?? "—") + (p.sex || "")) + '</span>';
      const dx = p.clinical_locked ? locked(null) : esc(p.diagnosis);
      const stCls = p.status === "discharged" ? "" : "green";
      const actions = p.status === "discharged"
        ? '<span class="muted">Archived</span>'
        : '<div class="row-actions">' +
            '<button type="button" class="btn secondary xs" data-open="' + esc(p.patient_id) + '">Chart</button>' +
            (canWrite ? '<button type="button" class="btn ghost xs" data-open-transfer="' + esc(p.patient_id) + '" data-cur-bed="' + esc(p.bed ?? "") + '">Transfer</button>' : '') +
            (canWrite ? '<button type="button" class="btn ghost xs" data-discharge="' + esc(p.patient_id) + '">Discharge</button>' : '') +
          '</div>';
      return '<tr data-patient="' + esc(p.patient_id) + '">' +
        '<td class="mono"><b>' + (p.bed == null ? "—" : "Bed " + p.bed) + '</b></td>' +
        '<td><strong>' + esc(p.clinical_locked ? p.patient_id : info[0]) + '</strong><br><span class="mono muted">' + esc(p.patient_id) + '</span></td>' +
        '<td>' + sexage + '</td>' +
        '<td>' + dx + '</td>' +
        '<td class="mono">' + esc(fmtWhen(p.admitted_at)) + '</td>' +
        '<td>' + esc(info[1]) + '</td>' +
        '<td><span class="badge-pill ' + stCls + '">' + esc(p.status) + '</span>' + (p.rule_applied ? ' <span class="badge-pill teal">Ward rule</span>' : '') + '</td>' +
        '<td>' + actions + '</td>' +
      '</tr>';
    }).join("") + '</tbody></table></div>';

  const mobile = '<div class="mobile-cards resp-cards">' + rows.map((p) => {
    const info = PATIENT_NAMES[p.patient_id] || ["Synthetic patient", "Dr. E. Vance"];
    const sexage = p.clinical_locked ? "Clinical locked" : ((p.age ?? "—") + (p.sex || ""));
    const dx = p.clinical_locked ? "Locked" : p.diagnosis;
    return '<article class="m-card">' +
      '<div class="m-card-head"><div><strong class="mono">' + (p.bed == null ? "Discharged" : "Bed " + p.bed) + '</strong> · <strong>' + esc(p.clinical_locked ? p.patient_id : info[0]) + '</strong></div><span class="badge-pill ' + (p.status === "discharged" ? "" : "green") + '">' + esc(p.status) + '</span></div>' +
      '<div class="m-card-meta"><span class="mono">' + esc(p.patient_id) + '</span><span>' + esc(sexage) + '</span><span>' + esc(dx) + '</span><span>' + esc(info[1]) + '</span></div>' +
      (p.rule_applied ? '<div class="mar-rule-cite">Ward rule applied · cited ' + esc(p.rule_citation || "Bed 3 note") + '</div>' : '') +
      '<div class="m-card-actions">' +
        '<button type="button" class="btn secondary xs" data-open="' + esc(p.patient_id) + '">Open chart</button>' +
        (p.status !== "discharged" && canWrite ? '<button type="button" class="btn ghost xs" data-open-transfer="' + esc(p.patient_id) + '" data-cur-bed="' + esc(p.bed ?? "") + '">Transfer</button>' : '') +
        (p.status !== "discharged" && canWrite ? '<button type="button" class="btn ghost xs" data-discharge="' + esc(p.patient_id) + '">Discharge</button>' : '') +
      '</div></article>';
  }).join("") + '</div>';

  list.innerHTML = desktop + mobile;
}

function wirePatients() {
  document.getElementById("patientSearch")?.addEventListener("input", () => renderPatients());
  document.getElementById("patientFilter")?.addEventListener("change", () => renderPatients());
  document.getElementById("admitOpen")?.addEventListener("click", () => openAdmitModal());
  document.getElementById("admitCancel")?.addEventListener("click", () => document.getElementById("admitDialog").close());
  document.getElementById("admitCloseX")?.addEventListener("click", () => document.getElementById("admitDialog").close());
  document.getElementById("dischargeCancel")?.addEventListener("click", () => document.getElementById("dischargeDialog").close());
  document.getElementById("transferCancel")?.addEventListener("click", () => document.getElementById("transferDialog").close());

  document.getElementById("admitForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const err = document.getElementById("admitError");
    const payload = {
      role: state.role,
      age: Number(form.age.value),
      sex: form.sex.value,
      diagnosis: form.diagnosis.value,
      medications: form.medications.value,
      bed: form.bed.value ? Number(form.bed.value) : null,
    };
    try {
      const res = await api("/api/patients", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      document.getElementById("admitDialog").close();
      form.reset();
      toast(res.rule_applied
        ? res.patient_id + " admitted to Bed " + res.bed + ". Ward rule applies, cited " + res.rule_citation + "."
        : res.patient_id + " admitted to Bed " + res.bed + ".");
      await loadPatients();
      await renderBoard();
    } catch (ex) {
      err.hidden = false;
      err.textContent = (ex.data && ex.data.error) || ex.message;
    }
  });

  document.getElementById("patientList")?.addEventListener("click", async (e) => {
    const open = e.target.closest("[data-open]");
    if (open && typeof window.vesperOpenChart === "function") {
      window.vesperOpenChart(open.dataset.open, "summary");
      return;
    }
    const tr = e.target.closest("[data-open-transfer]");
    if (tr) {
      transferId = tr.dataset.openTransfer;
      const err = document.getElementById("transferError");
      if (err) err.hidden = true;
      const data = await api("/api/patients?role=" + encodeURIComponent(state.role));
      const free = data.free_beds || [];
      document.getElementById("transferText").textContent = "Move synthetic " + transferId + " from Bed " + (tr.dataset.curBed || "—") + " to an available ward bed.";
      const sel = document.getElementById("transferBedSelect");
      sel.innerHTML = free.length
        ? free.map((b) => '<option value="' + b + '">Bed ' + b + '</option>').join("")
        : '<option value="">No free beds available</option>';
      document.getElementById("transferDialog").showModal();
      return;
    }
    const dis = e.target.closest("[data-discharge]");
    if (dis) {
      dischargeId = dis.dataset.discharge;
      document.getElementById("dischargeText").textContent = "Discharge synthetic " + dischargeId + "? The bed becomes free. The patient memory is archived, read-only, and stays in the ledger. Ward rules remain.";
      document.getElementById("dischargeDialog").showModal();
    }
  });

  document.getElementById("transferForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!transferId) return;
    const bed = Number(document.getElementById("transferBedSelect").value);
    const err = document.getElementById("transferError");
    if (!bed) { err.hidden = false; err.textContent = "No free bed available."; return; }
    try {
      const res = await api("/api/patients/" + encodeURIComponent(transferId) + "/transfer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role: state.role, bed }) });
      document.getElementById("transferDialog").close();
      toast("Transferred " + res.patient_id + " to Bed " + res.bed + ".");
      await loadPatients();
      await renderBoard();
    } catch (ex) {
      err.hidden = false;
      err.textContent = (ex.data && ex.data.error) || ex.message;
    }
  });

  document.getElementById("dischargeConfirm")?.addEventListener("click", async () => {
    if (!dischargeId) return;
    try {
      const res = await api("/api/patients/" + encodeURIComponent(dischargeId) + "/discharge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role: state.role }) });
      document.getElementById("dischargeDialog").close();
      toast("Discharged " + res.patient_id + ". Bed " + res.freed_bed + " is free.");
      await loadPatients();
      await renderBoard();
    } catch (ex) {
      toast((ex.data && ex.data.error) || ex.message);
    }
  });
}
wirePatients();

function renderLedgerRows() {
  const roleF = document.getElementById("ledgerRoleFilter")?.value || "";
  const patientF = (document.getElementById("ledgerPatientFilter")?.value || "").trim().toLowerCase();
  const allRows = window.vesperLedgerRows || [];
  const rows = allRows.filter((row) =>
    (!roleF || row.role === roleF) &&
    (!patientF || String(row.reason || "").toLowerCase().includes(patientF) || String(row.datapack || "").toLowerCase().includes(patientF) || String(row.action || "").toLowerCase().includes(patientF))
  );

  const sumEl = document.getElementById("ledgerSummary");
  if (sumEl) {
    const allowed = rows.filter((r) => r.decision === "allowed").length;
    const denied = rows.filter((r) => r.decision === "denied").length;
    sumEl.innerHTML =
      '<span class="ls-pill">Total entries <b>' + rows.length + '</b></span>' +
      '<span class="ls-pill allowed">Allowed <b>' + allowed + '</b></span>' +
      '<span class="ls-pill denied">Denied <b>' + denied + '</b></span>';
  }

  const box = document.getElementById("ledger");
  if (!box) return;
  if (!rows.length) {
    box.innerHTML = '<div class="empty-state-box">No ledger rows match these filters.</div>';
    return;
  }

  const desktop = '<div class="table-wrap resp-cards"><table class="data-table"><thead><tr><th>#</th><th>Role</th><th>Agent</th><th>Scope</th><th>Action</th><th>Decision</th><th>Reason</th></tr></thead><tbody>' +
    rows.map((row) =>
      '<tr>' +
        '<td class="mono muted">' + row.id + '</td>' +
        '<td><strong>' + esc(row.role) + '</strong></td>' +
        '<td class="mono muted">' + esc(row.agent_id) + '</td>' +
        '<td><span class="badge-pill">' + esc(row.datapack) + '</span></td>' +
        '<td class="mono">' + esc(row.action) + '</td>' +
        '<td><span class="badge-pill ' + (row.decision === "allowed" ? "green" : "red") + '">' + esc(row.decision) + '</span></td>' +
        '<td>' + esc(row.reason) + '</td>' +
      '</tr>'
    ).join("") + '</tbody></table></div>';

  const mobile = '<div class="mobile-cards resp-cards">' + rows.map((row) =>
    '<article class="m-card">' +
      '<div class="m-card-head"><div><span class="mono muted">#' + row.id + '</span> <strong>' + esc(row.role) + '</strong> · <span class="mono">' + esc(row.action) + '</span></div><span class="badge-pill ' + (row.decision === "allowed" ? "green" : "red") + '">' + esc(row.decision) + '</span></div>' +
      '<div style="font-size:12.5px;color:var(--ink-2)">' + esc(row.reason) + '</div>' +
    '</article>'
  ).join("") + '</div>';

  box.innerHTML = desktop + mobile;
}
document.getElementById("ledgerRoleFilter")?.addEventListener("change", renderLedgerRows);
document.getElementById("ledgerPatientFilter")?.addEventListener("input", renderLedgerRows);
document.getElementById("ledgerCsv")?.addEventListener("click", () => {
  const rows = window.vesperLedgerRows || [];
  const roleF = document.getElementById("ledgerRoleFilter")?.value || "";
  const patientF = (document.getElementById("ledgerPatientFilter")?.value || "").trim().toLowerCase();
  const filtered = rows.filter((row) => (!roleF || row.role === roleF) && (!patientF || String(row.reason || "").toLowerCase().includes(patientF)));
  const csv = ["id,role,agent,datapack,action,decision,reason"].concat(filtered.map((row) => [row.id, row.role, row.agent_id, row.datapack, row.action, row.decision, '"' + String(row.reason || "").replace(/"/g, '""') + '"'].join(","))).join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "vesper-access-ledger.csv";
  a.click();
});

// Bridge exports for clinical.js shell
window.vesperSetAppRole = (role) => { state.role = role; };
window.vesperRenderBoard = renderBoard;
window.vesperLoadPatients = loadPatients;
window.vesperLoadLedger = loadLedger;
window.vesperLoadWhy = loadWhy;
window.vesperRunBench = runBench;
window.vesperRefreshHandover = refresh;
window.vesperOpenAdmitModal = openAdmitModal;
