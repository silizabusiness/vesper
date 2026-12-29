const roleKey = "vesper-role";
let role = sessionStorage.getItem(roleKey) || "";
let chartId = "P-001";
let chartTab = "summary";
let chartData = null;

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
async function api(path, opts) {
  const res = await fetch(path, opts);
  return res.json();
}
function post(path, body) {
  return api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role, ...body }) });
}

function showLogin(show) {
  const el = document.getElementById("loginScreen");
  if (el) el.hidden = !show;
}

function applyRole(next) {
  role = next;
  sessionStorage.setItem(roleKey, role);
  const mapped = role === "ward_manager" ? "" : role;
  document.querySelectorAll(".role").forEach((b) => b.classList.toggle("on", b.dataset.role === mapped));
  const btn = mapped ? document.querySelector('.role[data-role="' + mapped + '"]') : null;
  if (btn) btn.click();
  const who = document.getElementById("signedRole");
  if (who) who.textContent = ({ nurse: "Nurse", physician: "Doctor", pharmacist: "Pharmacist", billing: "Billing", ward_manager: "Ward manager" })[role] || role;
  if (window.vesperSetRole) window.vesperSetRole(role);
  showLogin(false);
}

document.getElementById("loginScreen")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-login]");
  if (b) applyRole(b.dataset.login);
});
if (role) { showLogin(false); if (window.vesperSetRole) window.vesperSetRole(role); }

function openView(name) {
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("on", x.dataset.view === name));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("on", v.id === "view-" + name));
}

async function patients() {
  const data = await api("/api/patients?role=" + encodeURIComponent(role || "nurse"));
  return data.patients || [];
}

function fillSelect(sel, rows) {
  if (!sel) return;
  sel.innerHTML = rows.filter((p) => p.status !== "discharged").map((p) => '<option value="' + esc(p.patient_id) + '">Bed ' + esc(p.bed) + ' · ' + esc(p.patient_id) + '</option>').join("");
  if ([...sel.options].some((o) => o.value === chartId)) sel.value = chartId;
}

async function loadDashboard() {
  const box = document.getElementById("dashBody");
  const d = await api("/api/dashboard?role=" + encodeURIComponent(role || "nurse"));
  const alerts = (d.news2_alerts || []).map((a) => '<li><b>' + esc(a.patient_id) + '</b> NEWS2 ' + esc(a.news2) + ' · ' + esc(a.risk) + '</li>').join("") || "<li>No NEWS2 alerts for this role.</li>";
  box.innerHTML = '<p class="tool-label">Ward dashboard · synthetic</p><h2>Ward dashboard</h2>' +
    '<div class="dash-grid">' +
    '<article><b>' + esc(d.occupied) + ' / ' + esc(d.beds) + '</b><span>Beds occupied</span></article>' +
    '<article><b>' + esc(d.free) + '</b><span>Free beds</span></article>' +
    '<article><b>' + esc(d.overdue_meds) + '</b><span>Overdue medicines</span></article>' +
    '<article><b>' + esc(d.overdue_tasks) + '</b><span>Overdue tasks</span></article>' +
    '<article><b>' + esc(d.near_misses_prevented) + '</b><span>Held doses recorded</span></article>' +
    '</div><h3>NEWS2 alerts</h3><ul class="plain-list">' + alerts + '</ul>';
}

function newsBadge(o) {
  return '<span class="news news-' + esc(o.colour) + '">NEWS2 ' + esc(o.news2) + ' · ' + esc(o.risk) + '</span>';
}

function renderChart() {
  const body = document.getElementById("chartBody");
  const banner = document.getElementById("chartBanner");
  if (!chartData || chartData.denied) {
    banner.textContent = chartData?.error || "Chart unavailable.";
    body.innerHTML = '<p class="empty-state">' + esc(chartData?.error || "No chart.") + '</p>';
    return;
  }
  const h = chartData.header || {};
  const allergy = h.allergies || "No known allergies";
  const allergyClass = /no known/i.test(allergy) ? "" : "allergy";
  banner.innerHTML = '<b>' + esc(h.name || chartId) + '</b> · ' + esc(chartId) + ' · synthetic' +
    (h.age ? ' · ' + esc(h.sex) + ', ' + esc(h.age) : '') +
    (h.bed ? ' · Bed ' + esc(h.bed) : '') +
    ' · Allergies: <span class="' + allergyClass + '">' + esc(allergy) + '</span>' +
    ' · Code status: ' + esc(h.code_status || "Not recorded") +
    ' · Attending: ' + esc(h.attending || "Not recorded");
  const obs = chartData.observations || [];
  const last = obs[obs.length - 1];
  if (chartTab === "summary") {
    body.innerHTML = '<div class="ward-card"><h3>Summary</h3>' +
      (last ? '<p>Latest observations: RR ' + last.rr + '/min, SpO2 ' + last.spo2 + '%, BP ' + last.sbp + ' mmHg, pulse ' + last.pulse + ' bpm, temp ' + last.temp + ' °C. ' + newsBadge(last) + '</p>' : '<p>No observations.</p>') +
      '<p>' + (chartData.mar || []).length + ' medicine doses · ' + (chartData.tasks || []).length + ' tasks</p></div>';
  } else if (chartTab === "vitals") {
    const rows = obs.map((o) => '<tr><td>' + esc(new Date(o.observed_at).toLocaleString("en-GB", { timeZone: "Europe/Madrid" })) + '</td><td>' + o.rr + '</td><td>' + o.spo2 + '</td><td>' + o.sbp + '</td><td>' + o.pulse + '</td><td>' + o.temp + '</td><td>' + newsBadge(o) + '</td></tr>').join("");
    const spark = obs.map((o) => Number(o.pulse));
    const max = Math.max(80, ...spark);
    const bars = spark.map((v) => '<i style="height:' + Math.round((v / max) * 64) + 'px" title="' + v + ' bpm"></i>').join("");
    body.innerHTML = '<div class="ward-card"><h3>Vitals</h3><div class="spark" aria-label="Pulse trend">' + bars + '</div>' +
      '<table class="patient-table"><thead><tr><th>Time</th><th>RR /min</th><th>SpO2 %</th><th>SBP mmHg</th><th>Pulse bpm</th><th>Temp °C</th><th>NEWS2</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<form id="vitalsForm" class="vitals-form">' +
      '<label>RR /min <input name="rr" type="number" required></label>' +
      '<label>SpO2 % <input name="spo2" type="number" required></label>' +
      '<label>Scale <select name="spo2_scale"><option value="1">Scale 1</option><option value="2">Scale 2</option></select></label>' +
      '<label>Oxygen <select name="oxygen"><option value="false">Air</option><option value="true">Oxygen</option></select></label>' +
      '<label>SBP mmHg <input name="sbp" type="number" required></label>' +
      '<label>Pulse bpm <input name="pulse" type="number" required></label>' +
      '<label>Consciousness <select name="consciousness"><option value="A">Alert</option><option value="C">Confusion</option><option value="V">Voice</option><option value="P">Pain</option><option value="U">Unresponsive</option></select></label>' +
      '<label>Temp °C <input name="temp" type="number" step="0.1" required></label>' +
      '<button class="btn primary" type="submit">Record observations</button><p id="vitalsMsg" class="patients-note"></p></form></div>';
  } else if (chartTab === "mar") {
    body.innerHTML = '<div class="ward-card"><h3>Medicines · 5 rights</h3><p class="patients-note">Check patient, medicine, dose, route and time before recording.</p>' +
      (chartData.mar || []).map((m) => '<article class="mar-row"><b>' + esc(m.drug) + ' ' + esc(m.dose) + '</b><span>' + esc(m.status) + (m.reason ? ' · ' + esc(m.reason) : '') + '</span>' +
        (role === "nurse" || role === "physician" ? '<div class="card-actions"><button type="button" class="btn ghost" data-mar="' + m.id + '" data-status="given" data-drug="' + esc(m.drug + " " + m.dose) + '">Given</button>' +
        '<button type="button" class="btn ghost" data-mar="' + m.id + '" data-status="held" data-drug="' + esc(m.drug + " " + m.dose) + '">Hold</button>' +
        '<button type="button" class="btn ghost" data-mar="' + m.id + '" data-status="refused" data-drug="' + esc(m.drug + " " + m.dose) + '">Refused</button></div>' : '<p class="patients-note">Recording a dose is limited to nursing and medicine.</p>') + '</article>').join("") +
      '<p id="marMsg" class="patients-note"></p></div>';
  } else if (chartTab === "notes") {
    const notes = chartData.notes_hidden ? '<p class="empty-state">Notes are hidden for pharmacy.</p>' : ((chartData.notes || []).map((n) => '<article class="note"><b>' + esc(n.kind) + ' · ' + esc(n.author_role) + '</b><p>' + esc(n.body) + '</p></article>').join("") || '<p class="empty-state">No notes yet.</p>');
    body.innerHTML = '<div class="ward-card"><h3>Notes</h3>' + notes +
      '<form id="noteForm"><label>Template <select name="kind"><option value="nursing">Nursing note</option><option value="medical">Medical note</option></select></label>' +
      '<label>Note <textarea name="body" rows="3" placeholder="SBAR: situation, background, assessment, recommendation"></textarea></label>' +
      '<button class="btn primary" type="submit">Save note</button><p id="noteMsg"></p></form></div>';
  } else if (chartTab === "tasks") {
    const now = new Date("2027-01-11T07:00:00+01:00").getTime();
    body.innerHTML = '<div class="ward-card"><h3>Orders and tasks</h3>' + ((chartData.tasks || []).map((t) => {
      const overdue = t.status === "open" && new Date(t.due_at).getTime() < now;
      return '<p class="' + (overdue ? "overdue" : "") + '"><b>' + esc(t.title) + '</b> · due ' + esc(new Date(t.due_at).toLocaleString("en-GB", { timeZone: "Europe/Madrid" })) + (overdue ? " · overdue" : "") + '</p>';
    }).join("") || '<p class="empty-state">No tasks.</p>') + '</div>';
  } else {
    body.innerHTML = '<div class="ward-card"><h3>Timeline</h3>' + obs.map((o) => '<p>Observations · pulse ' + o.pulse + ' bpm · NEWS2 ' + o.news2 + '</p>').join("") + (chartData.notes || []).map((n) => '<p>' + esc(n.body) + '</p>').join("") + '</div>';
  }
}

async function loadChart() {
  const rows = await patients();
  fillSelect(document.getElementById("chartPatient"), rows);
  chartId = document.getElementById("chartPatient").value || chartId;
  chartData = await api("/api/patients/" + encodeURIComponent(chartId) + "/chart?role=" + encodeURIComponent(role || "nurse"));
  renderChart();
}

async function loadIpass() {
  const rows = await patients();
  fillSelect(document.getElementById("ipassPatient"), rows);
  const id = document.getElementById("ipassPatient").value || "P-001";
  const d = await api("/api/handover/" + encodeURIComponent(id) + "?role=" + encodeURIComponent(role || "nurse"));
  const box = document.getElementById("ipassBody");
  if (d.denied) { box.innerHTML = '<p class="empty-state">' + esc(d.error) + '</p>'; return; }
  box.innerHTML = '<article class="ward-card ipass"><h3>' + esc(d.patient_id) + ' · I-PASS</h3>' +
    '<p><b>Illness severity.</b> ' + esc(d.illness_severity) + '</p>' +
    '<p><b>Patient summary.</b> ' + esc(d.patient_summary) + '</p>' +
    '<p><b>Action list.</b> ' + esc((d.action_list || []).join("; ")) + '</p>' +
    '<p><b>Situation awareness.</b> ' + esc((d.situation_awareness || []).join("; ")) + '</p>' +
    '<p><b>Synthesis by receiver.</b> ' + esc(d.synthesis_by_receiver) + '</p>' +
    '<button class="btn" id="exportIpass" type="button">Export I-PASS</button></article>';
  document.getElementById("exportIpass")?.addEventListener("click", () => {
    const text = ["I-PASS · " + d.patient_id + " · synthetic", "Illness severity: " + d.illness_severity, "Patient summary: " + d.patient_summary, "Action list: " + (d.action_list || []).join("; "), "Situation awareness: " + (d.situation_awareness || []).join("; "), "Synthesis by receiver: " + d.synthesis_by_receiver].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    a.download = "vesper-ipass-" + d.patient_id + ".txt";
    a.click();
  });
}

async function loadMemory() {
  const box = document.getElementById("memoryBody");
  const d = await api("/api/rules?role=" + encodeURIComponent(role || "nurse"));
  if (d.denied) { box.innerHTML = '<p class="empty-state">' + esc(d.error) + '</p>'; return; }
  const can = (role || "nurse") === "physician";
  box.innerHTML = '<p class="tool-label">Ward memory · synthetic</p><h2>Rules learned</h2>' +
    '<form id="askRulesForm" class="patients-tools"><label class="search-label">Ask the memory <input name="question" placeholder="beta-blocker hold"></label><button class="btn primary" type="submit">Ask</button></form><div id="askRulesResult"></div>' +
    (d.rules || []).map((r) => '<article class="ward-card"><b>' + esc(r.rule_text) + '</b><p>Source: ' + esc(r.source) + '</p><p>Status: ' + esc(r.status) + (r.decided_by ? ' · ' + esc(r.decided_by) : '') + '</p><p>Reused: ' + esc(r.reused || "Not reused yet") + '</p>' +
    (can ? '<div class="card-actions"><button class="btn ghost" data-rule="' + r.id + '" data-decision="approved">Approve</button><button class="btn ghost" data-rule="' + r.id + '" data-decision="rejected">Reject</button><button class="btn ghost" data-rule="' + r.id + '" data-decision="retired">Retire</button></div>' : '') + '</article>').join("");
}

document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => {
  if (b.dataset.view === "dashboard") loadDashboard();
  if (b.dataset.view === "chart") loadChart();
  if (b.dataset.view === "ipass") loadIpass();
  if (b.dataset.view === "memory") loadMemory();
}));

document.getElementById("chartTabs")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-chart]");
  if (!b) return;
  chartTab = b.dataset.chart;
  document.querySelectorAll("#chartTabs button").forEach((x) => x.classList.toggle("on", x === b));
  renderChart();
});
document.getElementById("chartPatient")?.addEventListener("change", (e) => { chartId = e.target.value; loadChart(); });
document.getElementById("ipassPatient")?.addEventListener("change", loadIpass);
document.getElementById("printIpass")?.addEventListener("click", () => window.print());

document.getElementById("chartBody")?.addEventListener("submit", async (e) => {
  if (e.target.id === "vitalsForm") {
    e.preventDefault();
    const f = e.target;
    const res = await post("/api/patients/" + encodeURIComponent(chartId) + "/vitals", {
      rr: Number(f.rr.value), spo2: Number(f.spo2.value), spo2_scale: Number(f.spo2_scale.value),
      oxygen: f.oxygen.value === "true", sbp: Number(f.sbp.value), pulse: Number(f.pulse.value),
      consciousness: f.consciousness.value, temp: Number(f.temp.value),
    });
    document.getElementById("vitalsMsg").textContent = res.error || ("Saved. NEWS2 " + res.news2.total + " · " + res.news2.risk);
    if (!res.error && !res.failed && !res.denied) await loadChart();
  }
  if (e.target.id === "noteForm") {
    e.preventDefault();
    const f = e.target;
    const res = await post("/api/patients/" + encodeURIComponent(chartId) + "/notes", { kind: f.kind.value, body: f.body.value });
    if (!res.denied && !res.failed) await loadChart();
    else document.getElementById("noteMsg").textContent = res.error;
  }
});

let pendingMar = null;
document.getElementById("chartBody")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-mar]");
  if (!b) return;
  pendingMar = { id: b.dataset.mar, status: b.dataset.status };
  const dlg = document.getElementById("marDialog");
  document.getElementById("marDrug").textContent = (b.dataset.drug || "Dose") + " · " + b.dataset.status + " · synthetic " + chartId;
  document.getElementById("marFormError").textContent = "";
  dlg.querySelectorAll('input[type="checkbox"]').forEach((c) => { c.checked = false; });
  dlg.querySelector('[name="reason"]').value = "";
  dlg.showModal();
});
document.getElementById("marForm")?.addEventListener("submit", async (e) => {
  const submitter = e.submitter;
  if (!submitter || submitter.value === "cancel" || !pendingMar) return;
  const form = e.target;
  const rights = ["patient", "medicine", "dose", "route", "time"].every((n) => form.elements[n].checked);
  const reason = form.elements.reason.value.trim();
  if (!rights || ((pendingMar.status === "held" || pendingMar.status === "refused") && !reason)) {
    e.preventDefault();
    document.getElementById("marFormError").textContent = !rights ? "Confirm all five rights before recording." : "A hold or refusal needs a reason.";
    return;
  }
  const res = await post("/api/mar/" + pendingMar.id, { status: pendingMar.status, reason });
  await loadChart();
  const msg = document.getElementById("marMsg");
  if (msg) msg.textContent = res.error || res.rule_check || ("Recorded " + pendingMar.status + ".");
  pendingMar = null;
});

document.getElementById("memoryBody")?.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-rule]");
  if (!b) return;
  await post("/api/rules/" + b.dataset.rule, { decision: b.dataset.decision });
  await loadMemory();
});

document.getElementById("patientList")?.addEventListener("click", (e) => {
  const open = e.target.closest("[data-open]");
  if (!open) return;
  chartId = open.dataset.open;
  openView("chart");
  loadChart();
});

document.getElementById("memoryBody")?.addEventListener("submit", async (e) => {
  if (e.target.id !== "askRulesForm") return;
  e.preventDefault();
  const question = e.target.question.value;
  const res = await post("/api/rules/ask", { question });
  const box = document.getElementById("askRulesResult");
  if (res.denied || res.failed || res.error) { box.innerHTML = '<p class="empty-state">' + esc(res.error || "Could not ask the memory.") + '</p>'; return; }
  const cites = (res.citations || []).map((c) => '<li><b>' + esc(c.rule) + '</b> · ' + esc(c.source) + ' · ' + esc(c.status) + (c.approved_by ? ' · approved by ' + esc(c.approved_by) : '') + (c.reused ? ' · reused: ' + esc(c.reused) : '') + '</li>').join("");
  box.innerHTML = '<div class="ward-card"><p>' + esc(res.answer) + '</p>' + (cites ? '<ul>' + cites + '</ul>' : '') + '</div>';
});
