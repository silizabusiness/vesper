// Vesper Clinical Front End — Shell, Dashboard, Chart (SVG Vitals + NEWS2 + MAR), I-PASS, Ward Memory
const ROLE_LABELS = {
  nurse: "Nurse",
  physician: "Doctor",
  pharmacist: "Pharmacist",
  billing: "Billing",
  ward_manager: "Ward manager",
};

const VIEW_TITLES = {
  board: "Ward board",
  patients: "Patients",
  dashboard: "Ward dashboard",
  chart: "Patient chart",
  ipass: "Shift handover (I-PASS)",
  memory: "Ward memory",
  ledger: "Access ledger",
  handover: "Shift handover replay",
  why: "Why? Provenance",
  benchmark: "Context benchmark",
};

const ICONS = {
  alert: '<svg class="lucide" viewBox="0 0 24 24"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
  shieldOff: '<svg class="lucide" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"/><path d="m9.5 9.5 5 5"/><path d="m14.5 9.5-5 5"/></svg>',
  rule: '<svg class="lucide" viewBox="0 0 24 24"><path d="M12 2a8 8 0 0 0-8 8c0 2.7 1.3 5 3.3 6.5.5.4.7 1 .7 1.6V19a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2v-.9c0-.6.2-1.2.7-1.6A8 8 0 0 0 12 2Z"/><path d="M9 17h6"/></svg>',
  check: '<svg class="lucide" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
  bell: '<svg class="lucide" viewBox="0 0 24 24"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
};

let currentView = "board";
let chartId = "P-001";
let chartTab = "summary";
let vitalsMetric = "pulse";
let lastChartData = null;
let pendingMar = null;

function esc(s) {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function getRole() {
  return window.vesperRole || localStorage.getItem("vesper_role") || "nurse";
}

function showToast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { el.hidden = true; }, 4200);
}
window.vesperToast = showToast;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function fmtClinicalDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const dd = String(d.getDate()).padStart(2, "0");
  const mon = MONTHS[d.getMonth()];
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return dd + " " + mon + " " + hh + ":" + mm;
}
function fmtTimeOnly(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}
window.fmtClinicalDate = fmtClinicalDate;

async function get(path) {
  const role = getRole();
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(path + sep + "role=" + encodeURIComponent(role));
  return res.json();
}
async function post(path, body = {}) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role: getRole(), ...body }),
  });
  return res.json();
}

/* ================= RCP NEWS2 CLIENT AUTO-CALCULATOR ================= */
function scoreNews2Client(o) {
  const rr = o.rr <= 8 ? 3 : o.rr <= 11 ? 1 : o.rr <= 20 ? 0 : o.rr <= 24 ? 2 : 3;
  let spo2 = 0;
  if (o.spo2_scale === 1) {
    spo2 = o.spo2 <= 91 ? 3 : o.spo2 <= 93 ? 2 : o.spo2 <= 95 ? 1 : 0;
  } else {
    if (o.spo2 <= 83) spo2 = 3;
    else if (o.spo2 <= 85) spo2 = 2;
    else if (o.spo2 <= 87) spo2 = 1;
    else if (o.spo2 <= 92) spo2 = 0;
    else if (!o.oxygen) spo2 = 0;
    else if (o.spo2 <= 94) spo2 = 1;
    else if (o.spo2 <= 96) spo2 = 2;
    else spo2 = 3;
  }
  const oxygen = o.oxygen ? 2 : 0;
  const sbp = o.sbp <= 90 ? 3 : o.sbp <= 100 ? 2 : o.sbp <= 110 ? 1 : o.sbp <= 219 ? 0 : 3;
  const pulse = o.pulse <= 40 ? 3 : o.pulse <= 50 ? 1 : o.pulse <= 90 ? 0 : o.pulse <= 110 ? 1 : o.pulse <= 130 ? 2 : 3;
  const consciousness = o.consciousness === "A" ? 0 : 3;
  const temp = o.temp <= 35.0 ? 3 : o.temp <= 36.0 ? 1 : o.temp <= 38.0 ? 0 : o.temp <= 39.0 ? 1 : 2;
  const parts = { rr, spo2, oxygen, sbp, pulse, consciousness, temp };
  const total = rr + spo2 + oxygen + sbp + pulse + consciousness + temp;
  const single3 = Object.values(parts).some((n) => n === 3);
  let risk = "low", colour = "green";
  if (total >= 7) { risk = "high"; colour = "red"; }
  else if (total >= 5) { risk = "medium"; colour = "amber"; }
  else if (single3) { risk = "low-medium"; colour = "amber"; }
  return { total, parts, risk, colour, single3 };
}

/* ================= ROLE & NAVIGATION SHELL ================= */
function syncRoleUI(role) {
  window.vesperRole = role;
  localStorage.setItem("vesper_role", role);
  const sel = document.getElementById("roleSwitcher");
  if (sel && sel.value !== role) sel.value = role;
  const dot = document.getElementById("roleDot");
  if (dot) dot.dataset.role = role;
  const signed = document.getElementById("signedRole");
  if (signed) {
    signed.hidden = false;
    signed.textContent = "Currently signed in as " + (ROLE_LABELS[role] || role);
  }
  if (typeof window.vesperSetAppRole === "function") {
    window.vesperSetAppRole(role);
  }
}

async function navigate(view, opts = {}) {
  currentView = view;
  document.querySelectorAll(".view").forEach((el) => el.classList.toggle("on", el.id === "view-" + view));
  document.querySelectorAll(".sb-item[data-nav]").forEach((el) => el.classList.toggle("on", el.dataset.nav === view));
  document.querySelectorAll(".mtab[data-nav]").forEach((el) => el.classList.toggle("on", el.dataset.nav === view));

  const titleEl = document.getElementById("topbarTitle");
  if (titleEl) titleEl.textContent = VIEW_TITLES[view] || "Vesper";

  // Open Under the hood details if navigating to a sub-item
  if (["handover", "why", "benchmark"].includes(view)) {
    const hood = document.querySelector(".sb-hood");
    if (hood) hood.open = true;
  }

  // Close mobile more sheet & topbar dropdown
  const sheet = document.getElementById("moreSheet");
  if (sheet) sheet.hidden = true;
  const menu = document.getElementById("topbarMenu");
  if (menu) menu.hidden = true;

  if (view === "board" && typeof window.vesperRenderBoard === "function") await window.vesperRenderBoard();
  if (view === "patients" && typeof window.vesperLoadPatients === "function") await window.vesperLoadPatients();
  if (view === "dashboard") await loadDashboard();
  if (view === "chart") {
    if (opts.patientId) chartId = opts.patientId;
    if (opts.subtab) chartTab = opts.subtab;
    await fillPatientSelects();
    await loadChart();
  }
  if (view === "ipass") {
    if (opts.patientId) chartId = opts.patientId;
    await fillPatientSelects();
    await loadIpass();
  }
  if (view === "memory") await loadMemory();
  if (view === "ledger" && typeof window.vesperLoadLedger === "function") await window.vesperLoadLedger();
  if (view === "why" && typeof window.vesperLoadWhy === "function") await window.vesperLoadWhy();
  if (view === "benchmark" && typeof window.vesperRunBench === "function") await window.vesperRunBench();
  if (view === "handover" && typeof window.vesperRefreshHandover === "function") await window.vesperRefreshHandover();

  window.scrollTo({ top: 0, behavior: "instant" });
}
window.vesperNavigate = navigate;

window.vesperOpenChart = async function openPatientChart(patientId, subtab = "summary") {
  chartId = patientId || "P-001";
  chartTab = subtab || "summary";
  await navigate("chart", { patientId: chartId, subtab: chartTab });
};

async function fillPatientSelects() {
  const data = await get("/api/patients");
  const rows = (data.patients || []).filter((p) => p.status !== "discharged");
  const opts = rows.map((p) =>
    '<option value="' + esc(p.patient_id) + '"' + (p.patient_id === chartId ? " selected" : "") + '>' +
    (p.bed ? "Bed " + p.bed + " · " : "") + esc(p.patient_id) +
    (p.diagnosis ? " · " + esc(p.diagnosis) : "") +
    "</option>"
  ).join("");
  ["chartPatient", "ipassPatient"].forEach((id) => {
    const sel = document.getElementById(id);
    if (sel) sel.innerHTML = opts;
  });
  const sbBed = document.getElementById("sbBedCount");
  if (sbBed) sbBed.textContent = rows.length + "/12";
}

async function updateAlertBadges() {
  try {
    const d = await get("/api/dashboard");
    const n = (d.news2_alerts || []).length;
    ["sbAlertCount", "mAlertCount"].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = String(n);
      el.hidden = n === 0;
    });
    const sbBed = document.getElementById("sbBedCount");
    if (sbBed && d.beds) sbBed.textContent = d.occupied + "/" + d.beds;
  } catch {}
}

/* ================= WARD DASHBOARD ================= */
async function loadDashboard() {
  const box = document.getElementById("dashboardBody");
  if (!box) return;
  box.innerHTML = '<div class="surface-card pad"><p class="muted">Loading ward dashboard…</p></div>';
  const d = await get("/api/dashboard");
  const alerts = d.news2_alerts || [];
  const overdueMeds = d.overdue_meds_list || [];
  const overdueTasks = d.overdue_tasks_list || [];
  const bedsGrid = d.beds_grid || [];
  const rules = d.recent_rules || [];
  const isBilling = getRole() === "billing";

  // Sync alert badges
  ["sbAlertCount", "mAlertCount"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = String(alerts.length);
    el.hidden = alerts.length === 0;
  });

  const kpis =
    '<div class="kpi-grid">' +
      '<div class="kpi-card"><span class="kpi-label">Beds occupied</span><span class="kpi-val teal">' + d.occupied + ' / ' + d.beds + '</span><span class="kpi-sub">' + d.free + ' free bed' + (d.free === 1 ? '' : 's') + ' available</span></div>' +
      '<div class="kpi-card"><span class="kpi-label">NEWS2 alerts</span><span class="kpi-val ' + (alerts.length ? 'red' : '') + '">' + (isBilling ? '—' : alerts.length) + '</span><span class="kpi-sub">' + (isBilling ? 'Clinical scores hidden' : 'Score ≥ 5 or single 3') + '</span></div>' +
      '<div class="kpi-card"><span class="kpi-label">Overdue medicines</span><span class="kpi-val ' + (d.overdue_meds ? 'amber' : '') + '">' + d.overdue_meds + '</span><span class="kpi-sub">Scheduled before 07:00</span></div>' +
      '<div class="kpi-card"><span class="kpi-label">Overdue tasks</span><span class="kpi-val ' + (d.overdue_tasks ? 'amber' : '') + '">' + d.overdue_tasks + '</span><span class="kpi-sub">Open clinical actions</span></div>' +
      '<div class="kpi-card"><span class="kpi-label">Near-misses prevented</span><span class="kpi-val teal">' + d.near_misses_prevented + '</span><span class="kpi-sub">Held via ward memory</span></div>' +
    '</div>';

  const occHtml =
    '<div class="surface-card pad" style="margin-bottom:16px">' +
      '<div class="section-bar tight"><div><h2>Bed occupancy grid</h2><p class="section-sub">Ward 4B · 12 beds colour-coded by latest NEWS2 severity</p></div>' +
      '<div class="board-legend"><span class="leg"><i class="dot green"></i>Low (0–4)</span><span class="leg"><i class="dot amber"></i>Medium (5–6)</span><span class="leg"><i class="dot" style="background:#b91c1c"></i>High (≥7)</span><span class="leg"><i class="dot free"></i>Free</span></div></div>' +
      '<div class="occ-grid">' +
        bedsGrid.map((b) => {
          if (!b.occupied) {
            return '<button type="button" class="occ-tile free" data-admit-bed="' + b.bed + '"><div class="occ-top"><span>Bed ' + b.bed + '</span><span>Free</span></div><div class="occ-name">Available</div><div class="occ-dx">Click to admit</div></button>';
          }
          const riskCls = b.risk || "low";
          const colCls = b.colour === "red" ? "red" : b.colour === "amber" ? "amber" : b.colour === "green" ? "green" : "";
          return '<button type="button" class="occ-tile ' + esc(riskCls) + '" data-open-chart="' + esc(b.patient_id) + '">' +
            '<div class="occ-top"><span>Bed ' + b.bed + '</span>' + (b.news2 != null ? '<span class="news2-badge ' + colCls + '">N' + b.news2 + '</span>' : '<span class="badge-pill">Locked</span>') + '</div>' +
            '<div class="occ-name">' + esc(b.name || b.patient_id) + '</div>' +
            '<div class="occ-dx">' + esc(b.diagnosis || (isBilling ? "Clinical locked" : "Admitted")) + '</div>' +
          '</button>';
        }).join("") +
      '</div>' +
    '</div>';

  const alertsTable = isBilling
    ? '<div class="denied-box">' + ICONS.shieldOff + '<h3>NEWS2 alerts hidden for Billing</h3><p>Billing sees bed occupancy counts only, never clinical observations or scores.</p></div>'
    : !alerts.length
      ? '<div class="empty-state-box">No active medium or high NEWS2 alerts on Ward 4B.</div>'
      : '<div class="table-wrap resp-cards"><table class="data-table"><thead><tr><th>Bed</th><th>Patient</th><th>NEWS2</th><th>Trend</th><th>Last obs</th><th></th></tr></thead><tbody>' +
        alerts.map((a) =>
          '<tr>' +
            '<td class="mono"><b>Bed ' + esc(a.bed ?? "—") + '</b></td>' +
            '<td><strong>' + esc(a.name || a.patient_id) + '</strong><br><small class="muted mono">' + esc(a.patient_id) + (a.diagnosis ? ' · ' + esc(a.diagnosis) : '') + '</small></td>' +
            '<td><span class="news2-badge ' + esc(a.colour) + '">NEWS2 ' + a.news2 + ' · ' + esc(a.risk) + '</span></td>' +
            '<td><span class="badge-pill ' + (a.colour === "red" ? "red" : "amber") + '">' + esc(a.trend || "Monitoring") + '</span></td>' +
            '<td class="mono">' + esc(fmtClinicalDate(a.observed_at)) + (a.pulse ? '<br><small class="muted">HR ' + a.pulse + ' · SpO₂ ' + a.spo2 + '% · RR ' + a.rr + '</small>' : '') + '</td>' +
            '<td><div class="row-actions">' +
              '<button type="button" class="btn danger-outline xs" data-escalate="' + esc(a.patient_id) + '" data-bed="' + esc(a.bed ?? "") + '" data-score="' + a.news2 + '">' + ICONS.bell + ' Escalate</button>' +
              '<button type="button" class="btn ghost xs" data-open-chart="' + esc(a.patient_id) + '">Chart</button>' +
            '</div></td>' +
          '</tr>'
        ).join("") + '</tbody></table></div>' +
        '<div class="mobile-cards resp-cards">' +
        alerts.map((a) =>
          '<article class="m-card">' +
            '<div class="m-card-head"><div><strong class="mono">Bed ' + esc(a.bed ?? "—") + '</strong> · <strong>' + esc(a.name || a.patient_id) + '</strong></div><span class="news2-badge ' + esc(a.colour) + '">NEWS2 ' + a.news2 + ' · ' + esc(a.risk) + '</span></div>' +
            '<div class="m-card-meta"><span>' + esc(a.diagnosis || a.patient_id) + '</span><span>' + esc(a.trend || "Monitoring") + '</span><span class="mono">' + esc(fmtClinicalDate(a.observed_at)) + '</span></div>' +
            '<div class="m-card-actions"><button type="button" class="btn danger-outline xs" data-escalate="' + esc(a.patient_id) + '" data-bed="' + esc(a.bed ?? "") + '" data-score="' + a.news2 + '">' + ICONS.bell + ' Escalate</button><button type="button" class="btn secondary xs" data-open-chart="' + esc(a.patient_id) + '">Open chart</button></div>' +
          '</article>'
        ).join("") + '</div>';

  const overdueMedsHtml = isBilling
    ? '<p class="muted">Clinical medication list hidden for Billing.</p>'
    : !overdueMeds.length
      ? '<p class="muted">No overdue medicines.</p>'
      : '<div class="op-list">' + overdueMeds.map((m) =>
          '<div class="op-item"><div><strong>' + esc(m.drug) + ' ' + esc(m.dose) + ' <span class="badge-pill red">Overdue</span></strong>' +
          '<small>Bed ' + esc(m.bed ?? "—") + ' · ' + esc(m.name) + ' · Due <span class="mono">' + esc(fmtClinicalDate(m.due_at)) + '</span></small></div>' +
          '<button type="button" class="btn secondary xs" data-open-mar="' + esc(m.patient_id) + '">Open MAR</button></div>'
        ).join("") + '</div>';

  const overdueTasksHtml = isBilling
    ? '<p class="muted">Clinical tasks hidden for Billing.</p>'
    : !overdueTasks.length
      ? '<p class="muted">No overdue tasks.</p>'
      : '<div class="op-list">' + overdueTasks.map((t) =>
          '<div class="op-item"><div><strong>' + esc(t.title) + '</strong>' +
          '<small>Bed ' + esc(t.bed ?? "—") + ' · ' + esc(t.name) + ' · Due <span class="mono">' + esc(fmtClinicalDate(t.due_at)) + '</span></small></div>' +
          '<button type="button" class="btn secondary xs" data-open-tasks="' + esc(t.patient_id) + '">Open</button></div>'
        ).join("") + '</div>';

  const rulesHtml = isBilling
    ? '<p class="muted">Ward memory rules are clinical learning and closed to Billing.</p>'
    : !rules.length
      ? '<p class="muted">No approved ward rules yet.</p>'
      : '<div class="op-list">' + rules.map((r) =>
          '<div class="op-item"><div><strong>' + esc(r.rule_text) + '</strong>' +
          '<small>Source: ' + esc(r.source) + (r.reused ? ' · Reused: ' + esc(r.reused) : '') + '</small></div>' +
          '<span class="badge-pill teal">Approved</span></div>'
        ).join("") + '</div>';

  box.innerHTML =
    kpis +
    occHtml +
    '<div class="surface-card" style="margin-bottom:16px"><div class="section-bar tight" style="padding:16px 16px 0"><div><h2>NEWS2 escalation alerts</h2><p class="section-sub">Patients requiring clinical review or escalation per RCP NEWS2 protocol</p></div></div>' + alertsTable + '</div>' +
    '<div class="dash-grid-eq">' +
      '<div class="surface-card pad"><h3>Overdue medicines</h3>' + overdueMedsHtml + '</div>' +
      '<div class="surface-card pad"><h3>Overdue clinical tasks</h3>' + overdueTasksHtml + '</div>' +
    '</div>' +
    '<div class="surface-card pad"><div class="section-bar tight"><div><h3>Near-misses prevented &amp; recent ward rule reuse</h3><p class="section-sub">' + d.near_misses_prevented + ' held dose' + (d.near_misses_prevented === 1 ? '' : 's') + ' guarded by governed ward memory</p></div><button type="button" class="btn ghost xs" data-nav="memory">Manage ward memory</button></div>' + rulesHtml + '</div>';
}

/* ================= INLINE SVG MULTI-PARAMETER VITALS CHART ================= */
const METRIC_SPEC = {
  pulse: { label: "Pulse", unit: "bpm", key: "pulse", min: 35, max: 135, bands: [{ y1: 35, y2: 40, fill: "#fee2e2" }, { y1: 40, y2: 50, fill: "#fef3c7" }, { y1: 51, y2: 90, fill: "#f0fdf4" }, { y1: 91, y2: 110, fill: "#fef3c7" }, { y1: 111, y2: 135, fill: "#fee2e2" }], ruleLine: { y: 55, label: "Ward rule: hold beta-blocker < 55 bpm" } },
  sbp:   { label: "Systolic BP", unit: "mmHg", key: "sbp", min: 80, max: 170, bands: [{ y1: 80, y2: 90, fill: "#fee2e2" }, { y1: 90, y2: 110, fill: "#fef3c7" }, { y1: 111, y2: 170, fill: "#f0fdf4" }] },
  spo2:  { label: "SpO₂", unit: "%", key: "spo2", min: 85, max: 100, bands: [{ y1: 85, y2: 91, fill: "#fee2e2" }, { y1: 91, y2: 95, fill: "#fef3c7" }, { y1: 96, y2: 100, fill: "#f0fdf4" }] },
  rr:    { label: "Resp. rate", unit: "/min", key: "rr", min: 8, max: 30, bands: [{ y1: 8, y2: 11, fill: "#fef3c7" }, { y1: 12, y2: 20, fill: "#f0fdf4" }, { y1: 21, y2: 24, fill: "#fef3c7" }, { y1: 25, y2: 30, fill: "#fee2e2" }] },
  temp:  { label: "Temperature", unit: "°C", key: "temp", min: 35.0, max: 39.5, bands: [{ y1: 35.0, y2: 36.0, fill: "#fef3c7" }, { y1: 36.1, y2: 38.0, fill: "#f0fdf4" }, { y1: 38.1, y2: 39.0, fill: "#fef3c7" }, { y1: 39.1, y2: 39.5, fill: "#fee2e2" }] },
};

function renderVitalsChartSVG(obsList, metricKey) {
  const spec = METRIC_SPEC[metricKey] || METRIC_SPEC.pulse;
  if (!obsList || !obsList.length) {
    return '<div class="empty-state-box">No observations recorded yet.</div>';
  }
  const W = 720, H = 228;
  const padL = 54, padR = 46, padT = 22, padB = 38;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const vals = obsList.map((o) => Number(o[spec.key]));
  const yMin = Math.min(spec.min, ...vals);
  const yMax = Math.max(spec.max, ...vals);
  const yScale = (v) => padT + plotH - ((v - yMin) / (yMax - yMin || 1)) * plotH;
  const xScale = (i) => obsList.length === 1 ? padL + plotW / 2 : padL + (i / (obsList.length - 1)) * plotW;

  // Shaded NEWS2 bands
  const bandsSvg = (spec.bands || []).map((b) => {
    const top = Math.max(padT, yScale(Math.min(yMax, b.y2)));
    const bot = Math.min(padT + plotH, yScale(Math.max(yMin, b.y1)));
    const h = Math.max(0, bot - top);
    return '<rect x="' + padL + '" y="' + top.toFixed(1) + '" width="' + plotW + '" height="' + h.toFixed(1) + '" fill="' + b.fill + '" opacity="0.7"/>';
  }).join("");

  // Horizontal grid + Y ticks
  const ticks = 5;
  let gridSvg = "";
  for (let i = 0; i <= ticks; i++) {
    const v = yMin + ((yMax - yMin) * i) / ticks;
    const y = yScale(v);
    const lbl = metricKey === "temp" ? v.toFixed(1) : String(Math.round(v));
    gridSvg += '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '" stroke="#cbd5e1" stroke-width="0.7" stroke-dasharray="3,3"/>';
    gridSvg += '<text x="' + (padL - 8) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end" font-family="IBM Plex Mono, monospace" font-size="10.5" fill="#64748b">' + lbl + '</text>';
  }

  // Optional ward-rule line (55 bpm on Pulse)
  let ruleSvg = "";
  if (spec.ruleLine && spec.ruleLine.y >= yMin && spec.ruleLine.y <= yMax) {
    const ry = yScale(spec.ruleLine.y);
    ruleSvg = '<line x1="' + padL + '" y1="' + ry.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + ry.toFixed(1) + '" stroke="#b91c1c" stroke-width="1.3" stroke-dasharray="5,4"/>' +
      '<text x="' + (padL + 8) + '" y="' + (ry - 6).toFixed(1) + '" text-anchor="start" font-family="IBM Plex Sans, sans-serif" font-size="10.5" font-weight="600" fill="#b91c1c">' + esc(spec.ruleLine.label) + '</text>';
  }

  // Line + points + value labels + X labels
  const pts = obsList.map((o, i) => ({ x: xScale(i), y: yScale(Number(o[spec.key])), v: Number(o[spec.key]), t: fmtClinicalDate(o.observed_at) }));
  const poly = pts.map((p) => p.x.toFixed(1) + "," + p.y.toFixed(1)).join(" ");
  const lineSvg = pts.length > 1
    ? '<polyline fill="none" stroke="#004855" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="' + poly + '"/>'
    : "";
  const dotsSvg = pts.map((p, idx) =>
    '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="4.5" fill="#ffffff" stroke="#004855" stroke-width="2.5"/>' +
    '<text x="' + p.x.toFixed(1) + '" y="' + (p.y - 10).toFixed(1) + '" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="11" font-weight="700" fill="#0f172a">' + (metricKey === "temp" ? p.v.toFixed(1) : p.v) + '</text>' +
    '<text x="' + p.x.toFixed(1) + '" y="' + (H - 12) + '" text-anchor="' + (pts.length > 1 && idx === 0 ? "start" : pts.length > 1 && idx === pts.length - 1 ? "end" : "middle") + '" font-family="IBM Plex Mono, monospace" font-size="10.5" fill="#475569">' + esc(p.t) + '</text>'
  ).join("");

  return '<div class="svg-chart-wrap">' +
    '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(spec.label) + ' trend chart">' +
      bandsSvg +
      '<rect x="' + padL + '" y="' + padT + '" width="' + plotW + '" height="' + plotH + '" fill="none" stroke="#cbd5e1" stroke-width="1"/>' +
      gridSvg +
      ruleSvg +
      lineSvg +
      dotsSvg +
      '<text x="12" y="' + (padT + plotH / 2) + '" transform="rotate(-90 12 ' + (padT + plotH / 2) + ')" text-anchor="middle" font-family="IBM Plex Sans, sans-serif" font-size="11" font-weight="600" fill="#475569">' + esc(spec.label + " (" + spec.unit + ")") + '</text>' +
    '</svg>' +
  '</div>' +
  '<div class="chart-legend-row">' +
    '<span><i class="swatch" style="background:#004855"></i>' + esc(spec.label) + ' (' + esc(spec.unit) + ')</span>' +
    '<span><i class="swatch" style="background:#bbf7d0;height:8px"></i>NEWS2 0 normal band</span>' +
    '<span><i class="swatch" style="background:#fde68a;height:8px"></i>NEWS2 1–2 caution</span>' +
    '<span><i class="swatch" style="background:#fecaca;height:8px"></i>NEWS2 3 critical</span>' +
  '</div>';
}

/* ================= PATIENT CHART ================= */
async function loadChart() {
  const banner = document.getElementById("chartBanner");
  const body = document.getElementById("chartBody");
  const crumb = document.getElementById("chartCrumbId");
  if (!body) return;
  if (crumb) crumb.textContent = chartId;
  const sel = document.getElementById("chartPatient");
  if (sel && sel.value !== chartId) sel.value = chartId;

  const data = await get("/api/patients/" + encodeURIComponent(chartId) + "/chart");
  lastChartData = data;

  if (data.denied) {
    if (banner) banner.innerHTML = '<div class="ph-row"><div class="ph-identity"><span class="ph-id">' + esc(chartId) + '</span><span class="locked-field">Access restricted</span></div></div>';
    body.innerHTML = '<div class="denied-box">' + ICONS.shieldOff + '<h3>Clinical chart access denied</h3><p>' + esc(data.error) + '</p><p class="muted" style="margin-top:8px">This denial has been recorded in the YugabyteDB access ledger.</p></div>';
    return;
  }

  const h = data.header || {};
  const latest = (data.observations || []).slice(-1)[0];
  const isNkda = /no known/i.test(h.allergies || "");
  const isDnacpr = /dnacpr/i.test(h.code_status || "");

  if (banner) {
    banner.innerHTML =
      '<div class="ph-row">' +
        '<div class="ph-identity">' +
          '<h2 class="ph-name">' + esc(h.name || data.patient_id) + '</h2>' +
          '<span class="ph-id">' + esc(data.patient_id) + '</span>' +
          '<span class="ph-demo">' + esc((h.age ?? "—") + (h.sex || "")) + ' · ' + (h.bed != null ? 'Bed ' + h.bed : 'Discharged') + (h.diagnosis ? ' · ' + esc(h.diagnosis) : '') + '</span>' +
          '<span class="syn-chip">Synthetic</span>' +
        '</div>' +
        '<div class="ph-badges">' +
          (latest ? '<span class="news2-badge ' + esc(latest.colour) + '">NEWS2 ' + latest.news2 + ' · ' + esc(latest.risk) + '</span>' : '<span class="news2-badge">No obs</span>') +
          '<span class="badge-pill ' + (isDnacpr ? 'amber' : 'blue') + '">' + esc(h.code_status || "For resuscitation") + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="ph-meta-row">' +
        '<span class="allergy-pill ' + (isNkda ? 'nkda' : '') + '">' + (isNkda ? '' : ICONS.alert) + ' Allergies: ' + esc(h.allergies || "No known allergies") + '</span>' +
        '<div class="ph-clinical-meta">' +
          '<span>Consultant: <strong>' + esc(h.consultant || h.attending || "Dr. E. Vance") + '</strong></span>' +
          (latest ? '<span>Last obs: <strong class="mono">' + esc(fmtClinicalDate(latest.observed_at)) + '</strong></span>' : '') +
        '</div>' +
      '</div>';
  }

  document.querySelectorAll(".ctab").forEach((b) => b.classList.toggle("on", b.dataset.ctab === chartTab));

  const canWrite = getRole() === "nurse" || getRole() === "physician";

  if (chartTab === "summary") {
    const heldMeds = (data.mar || []).filter((m) => m.status === "held");
    const openTasks = (data.tasks || []).filter((t) => t.status === "open");
    const latestNote = (data.notes || []).slice(-1)[0];
    body.innerHTML =
      '<div class="summary-grid">' +
        '<div class="surface-card pad">' +
          '<div class="section-bar tight"><h3>Latest observations</h3><button type="button" class="btn ghost xs" data-jump-ctab="vitals">Full chart</button></div>' +
          (latest
            ? '<div class="vital-mini-grid">' +
                '<div class="v-tile"><span>Pulse</span><strong>' + latest.pulse + '</strong><small>bpm</small></div>' +
                '<div class="v-tile"><span>Systolic BP</span><strong>' + latest.sbp + '</strong><small>mmHg</small></div>' +
                '<div class="v-tile"><span>SpO₂</span><strong>' + latest.spo2 + '%</strong><small>' + (latest.oxygen ? 'O₂' : 'Air') + ' · S' + latest.spo2_scale + '</small></div>' +
                '<div class="v-tile"><span>Resp. rate</span><strong>' + latest.rr + '</strong><small>/min</small></div>' +
                '<div class="v-tile"><span>Temp</span><strong>' + latest.temp + '°C</strong><small>Core</small></div>' +
                '<div class="v-tile"><span>AVPU</span><strong>' + esc(latest.consciousness) + '</strong><small>NEWS2 ' + latest.news2 + '</small></div>' +
              '</div>'
            : '<p class="muted">No observations recorded.</p>') +
        '</div>' +
        '<div class="surface-card pad">' +
          '<div class="section-bar tight"><h3>Active medications</h3><button type="button" class="btn ghost xs" data-jump-ctab="mar">Open MAR</button></div>' +
          ((data.mar || []).length
            ? '<div class="op-list">' + (data.mar || []).map((m) =>
                '<div class="op-item"><div><strong>' + esc(m.drug) + ' ' + esc(m.dose) + ' <small class="muted">(' + esc(m.route || "PO") + ' · ' + esc(m.frequency || "OD") + ')</small></strong>' +
                (m.reason ? '<small>' + esc(m.reason) + '</small>' : '<small>Scheduled ' + esc((m.scheduled_times || [fmtTimeOnly(m.due_at)]).join(" / ")) + '</small>') +
                '</div><span class="badge-pill ' + (m.status === "given" ? "green" : m.status === "held" ? "amber" : m.status === "refused" ? "red" : "blue") + '">' + esc(m.status) + '</span></div>'
              ).join("") + '</div>'
            : '<p class="muted">No active medications.</p>') +
          (heldMeds.some((m) => m.rule_citation)
            ? '<div class="mar-rule-cite">' + ICONS.rule + '<span>' + esc(heldMeds.find((m) => m.rule_citation).rule_citation) + '</span></div>'
            : '') +
        '</div>' +
        '<div class="surface-card pad">' +
          '<div class="section-bar tight"><h3>Open orders &amp; tasks</h3><button type="button" class="btn ghost xs" data-jump-ctab="tasks">All tasks</button></div>' +
          (openTasks.length
            ? '<div class="op-list">' + openTasks.map((t) =>
                '<div class="op-item"><div><strong>' + esc(t.title) + '</strong><small class="mono">Due ' + esc(fmtClinicalDate(t.due_at)) + '</small></div><span class="badge-pill amber">Open</span></div>'
              ).join("") + '</div>'
            : '<p class="muted">No open tasks.</p>') +
        '</div>' +
        '<div class="surface-card pad">' +
          '<div class="section-bar tight"><h3>Latest clinical note</h3><button type="button" class="btn ghost xs" data-jump-ctab="notes">All notes</button></div>' +
          (data.notes_hidden
            ? '<p class="muted">Clinical notes are hidden for Pharmacist by role policy.</p>'
            : latestNote
              ? '<p style="margin:0 0 8px">' + esc(latestNote.body) + '</p><small class="muted">' + esc(latestNote.kind) + ' · ' + esc(ROLE_LABELS[latestNote.author_role] || latestNote.author_role) + ' · <span class="mono">' + esc(fmtClinicalDate(latestNote.at)) + '</span></small>'
              : '<p class="muted">No notes recorded yet.</p>') +
          '<div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap">' +
            '<button type="button" class="btn secondary xs" data-open-ipass="' + esc(data.patient_id) + '">Open I-PASS handover</button>' +
            (canWrite ? '<button type="button" class="btn primary xs" data-jump-ctab="vitals">Record observations</button>' : '') +
          '</div>' +
        '</div>' +
      '</div>';
    return;
  }

  if (chartTab === "vitals") {
    const obsList = data.observations || [];
    const pills = Object.entries(METRIC_SPEC).map(([k, v]) =>
      '<button type="button" class="mpill' + (k === vitalsMetric ? ' on' : '') + '" data-vmetric="' + k + '">' + esc(v.label) + '</button>'
    ).join("");

    const tableDesktop =
      '<div class="table-wrap resp-cards"><table class="data-table"><thead><tr><th>Time</th><th>RR /min</th><th>SpO₂ %</th><th>O₂</th><th>SBP mmHg</th><th>Pulse bpm</th><th>AVPU</th><th>Temp °C</th><th>NEWS2</th></tr></thead><tbody>' +
      obsList.slice().reverse().map((o) =>
        '<tr>' +
          '<td class="mono">' + esc(fmtClinicalDate(o.observed_at)) + '</td>' +
          '<td class="mono">' + o.rr + '</td>' +
          '<td class="mono">' + o.spo2 + '% <small class="muted">S' + o.spo2_scale + '</small></td>' +
          '<td>' + (o.oxygen ? '<span class="badge-pill amber">O₂</span>' : '<span class="muted">Air</span>') + '</td>' +
          '<td class="mono">' + o.sbp + '</td>' +
          '<td class="mono"><b>' + o.pulse + '</b></td>' +
          '<td class="mono">' + esc(o.consciousness) + '</td>' +
          '<td class="mono">' + o.temp + '</td>' +
          '<td><span class="news2-badge ' + esc(o.colour) + '">NEWS2 ' + o.news2 + ' · ' + esc(o.risk) + '</span></td>' +
        '</tr>'
      ).join("") + '</tbody></table></div>';

    const cardsMobile =
      '<div class="mobile-cards resp-cards">' +
      obsList.slice().reverse().map((o) =>
        '<article class="m-card">' +
          '<div class="m-card-head"><span class="mono"><b>' + esc(fmtClinicalDate(o.observed_at)) + '</b></span><span class="news2-badge ' + esc(o.colour) + '">NEWS2 ' + o.news2 + ' · ' + esc(o.risk) + '</span></div>' +
          '<div class="m-card-meta mono">' +
            '<span>Pulse <b>' + o.pulse + '</b> bpm</span>' +
            '<span>SBP <b>' + o.sbp + '</b> mmHg</span>' +
            '<span>SpO₂ <b>' + o.spo2 + '%</b> (' + (o.oxygen ? 'O₂' : 'Air') + ')</span>' +
            '<span>RR <b>' + o.rr + '</b>/min</span>' +
            '<span>Temp <b>' + o.temp + '</b>°C</span>' +
            '<span>AVPU <b>' + esc(o.consciousness) + '</b></span>' +
          '</div>' +
        '</article>'
      ).join("") + '</div>';

    const obsForm = canWrite
      ? '<div class="surface-card pad" style="margin-top:16px">' +
          '<h3>Record observations (auto-calculates RCP NEWS2)</h3>' +
          '<form id="obsForm" class="clinical-form">' +
            '<div class="obs-form-grid">' +
              '<label>Resp. rate (/min)<input name="rr" type="number" min="4" max="60" value="16" required></label>' +
              '<label>SpO₂ (%)<input name="spo2" type="number" min="50" max="100" value="96" required></label>' +
              '<label>SpO₂ scale<select name="spo2_scale"><option value="1">Scale 1 (standard)</option><option value="2">Scale 2 (hypercapnic COPD)</option></select></label>' +
              '<label>Air or Oxygen<select name="oxygen"><option value="false">Room air</option><option value="true">Supplemental O₂ (+2)</option></select></label>' +
              '<label>Systolic BP (mmHg)<input name="sbp" type="number" min="50" max="260" value="118" required></label>' +
              '<label>Pulse (bpm)<input name="pulse" type="number" min="25" max="220" value="54" required></label>' +
              '<label>Consciousness (ACVPU)<select name="consciousness"><option value="A">A — Alert (0)</option><option value="C">C — New confusion (+3)</option><option value="V">V — Voice (+3)</option><option value="P">P — Pain (+3)</option><option value="U">U — Unresponsive (+3)</option></select></label>' +
              '<label>Temperature (°C)<input name="temp" type="number" step="0.1" min="32" max="43" value="36.7" required></label>' +
            '</div>' +
            '<div class="news2-live-bar" id="news2LiveBar"></div>' +
            '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">' +
              '<button type="submit" class="btn primary">Save observations</button>' +
              '<span id="obsMsg" class="muted"></span>' +
            '</div>' +
          '</form>' +
        '</div>'
      : '';

    body.innerHTML =
      '<div class="surface-card vitals-chart-card">' +
        '<div class="vitals-chart-head"><div><h3>Observations trend</h3><p class="section-sub">RCP NEWS2 reference bands with bedside timestamps</p></div><div class="metric-pills">' + pills + '</div></div>' +
        '<div id="vitalsSvgHost">' + renderVitalsChartSVG(obsList, vitalsMetric) + '</div>' +
      '</div>' +
      '<div class="surface-card">' +
        '<div class="section-bar tight" style="padding:14px 16px 0"><h3>Observation history</h3><span class="muted mono">' + obsList.length + ' sets</span></div>' +
        tableDesktop + cardsMobile +
      '</div>' +
      obsForm;

    updateLiveNews2Preview();
    return;
  }

  if (chartTab === "mar") {
    const marRows = data.mar || [];
    const renderSlots = (m) => {
      const times = m.scheduled_times && m.scheduled_times.length ? m.scheduled_times : [fmtTimeOnly(m.due_at)];
      const dueTime = fmtTimeOnly(m.due_at);
      return '<div class="mar-slot-list">' + times.map((t, idx) => {
        const isPrimary = t === dueTime || idx === 0;
        let st = isPrimary ? m.status : "scheduled";
        if (st === "scheduled" && m.due_at && m.due_at < "2027-01-11T06:00:00.000Z" && isPrimary) st = "overdue";
        return '<span class="mar-slot ' + esc(st) + '">' + esc(t) + ' · ' + esc(st) + '</span>';
      }).join("") + '</div>';
    };

    const marActions = (m) => canWrite
      ? '<div class="row-actions">' +
          '<button type="button" class="btn secondary xs" data-mar="' + m.id + '" data-status="given" data-drug="' + esc(m.drug + " " + m.dose) + '">Give</button>' +
          '<button type="button" class="btn ghost xs" data-mar="' + m.id + '" data-status="held" data-drug="' + esc(m.drug + " " + m.dose) + '">Hold</button>' +
          '<button type="button" class="btn ghost xs" data-mar="' + m.id + '" data-status="refused" data-drug="' + esc(m.drug + " " + m.dose) + '">Refuse</button>' +
        '</div>'
      : '<span class="muted">Read-only</span>';

    const desktopMar =
      '<div class="table-wrap resp-cards"><table class="data-table"><thead><tr><th>Medicine &amp; dose</th><th>Route</th><th>Freq</th><th>Scheduled times</th><th>Clinical note / citation</th><th>Record</th></tr></thead><tbody>' +
      marRows.map((m) =>
        '<tr>' +
          '<td><strong>' + esc(m.drug) + '</strong><br><span class="mono muted">' + esc(m.dose) + '</span></td>' +
          '<td><span class="badge-pill">' + esc(m.route || "PO") + '</span></td>' +
          '<td class="mono">' + esc(m.frequency || "OD") + '</td>' +
          '<td>' + renderSlots(m) + '</td>' +
          '<td>' + (m.reason ? '<div>' + esc(m.reason) + '</div>' : '<span class="muted">—</span>') +
            (m.rule_citation ? '<div class="mar-rule-cite">' + ICONS.rule + '<span>' + esc(m.rule_citation) + '</span></div>' : '') +
          '</td>' +
          '<td>' + marActions(m) + '</td>' +
        '</tr>'
      ).join("") + '</tbody></table></div>';

    const mobileMar =
      '<div class="mobile-cards resp-cards">' +
      marRows.map((m) =>
        '<article class="m-card">' +
          '<div class="m-card-head"><div><strong>' + esc(m.drug) + '</strong> <span class="mono">' + esc(m.dose) + '</span></div><span class="badge-pill">' + esc(m.route || "PO") + ' · ' + esc(m.frequency || "OD") + '</span></div>' +
          renderSlots(m) +
          (m.reason ? '<div style="font-size:12.5px;color:var(--ink-2)">' + esc(m.reason) + '</div>' : '') +
          (m.rule_citation ? '<div class="mar-rule-cite">' + ICONS.rule + '<span>' + esc(m.rule_citation) + '</span></div>' : '') +
          '<div class="m-card-actions">' + marActions(m) + '</div>' +
        '</article>'
      ).join("") + '</div>';

    body.innerHTML =
      '<div class="surface-card">' +
        '<div class="section-bar tight" style="padding:16px 16px 10px"><div><h3>Medication Administration Record (MAR)</h3><p class="section-sub">Five Rights verification enforced on every Give, Hold or Refuse action.</p></div><span id="marMsg" class="badge-pill teal" hidden></span></div>' +
        (marRows.length ? desktopMar + mobileMar : '<div class="empty-state-box">No scheduled medicines for this patient.</div>') +
      '</div>';
    return;
  }

  if (chartTab === "notes") {
    const notesHtml = data.notes_hidden
      ? '<div class="denied-box">' + ICONS.shieldOff + '<h3>Clinical notes hidden for Pharmacist</h3><p>Pharmacists see observations, MAR and ward rules, not free-text clinical notes.</p></div>'
      : !(data.notes || []).length
        ? '<div class="empty-state-box">No clinical notes recorded yet.</div>'
        : (data.notes || []).slice().reverse().map((n) =>
            '<article class="note-card">' +
              '<div class="note-card-head"><div style="display:flex;gap:6px;align-items:center"><span class="badge-pill ' + (n.kind === "medical" ? "blue" : "teal") + '">' + esc(n.kind) + '</span><strong>' + esc(ROLE_LABELS[n.author_role] || n.author_role) + '</strong></div><span class="mono muted">' + esc(fmtClinicalDate(n.at)) + '</span></div>' +
              '<p>' + esc(n.body) + '</p>' +
            '</article>'
          ).join("");

    const noteForm = canWrite
      ? '<div class="surface-card pad" style="margin-top:16px"><h3>Add clinical note</h3>' +
          '<form id="noteForm" class="clinical-form">' +
            '<label>Note type<select name="kind"><option value="nursing">Nursing note</option><option value="medical">Medical note</option></select></label>' +
            '<label>Clinical entry<textarea name="body" rows="3" required placeholder="Document bedside findings, medication holds or escalation plan…"></textarea></label>' +
            '<div style="display:flex;align-items:center;gap:12px"><button type="submit" class="btn primary">Save note</button><span id="noteMsg" class="muted"></span></div>' +
          '</form></div>'
      : '';
    body.innerHTML = notesHtml + noteForm;
    return;
  }

  if (chartTab === "tasks") {
    const tasks = data.tasks || [];
    body.innerHTML =
      '<div class="surface-card pad">' +
        '<h3>Orders &amp; clinical tasks</h3>' +
        (tasks.length
          ? '<div class="op-list">' + tasks.map((t) => {
              const overdue = t.status === "open" && t.due_at && t.due_at < "2027-01-11T06:00:00.000Z";
              return '<div class="op-item"><div><strong>' + esc(t.title) + '</strong><small class="mono">Due ' + esc(fmtClinicalDate(t.due_at)) + '</small></div>' +
                '<span class="badge-pill ' + (overdue ? "red" : t.status === "open" ? "amber" : "green") + '">' + (overdue ? "Overdue" : esc(t.status)) + '</span></div>';
            }).join("") + '</div>'
          : '<p class="muted">No orders or tasks for this patient.</p>') +
      '</div>';
    return;
  }

  if (chartTab === "timeline") {
    const events = [];
    (data.observations || []).forEach((o) => events.push({
      at: o.observed_at,
      dot: o.colour === "green" ? "green" : "amber",
      title: "Observations recorded · NEWS2 " + o.news2 + " (" + o.risk + ")",
      desc: "Pulse " + o.pulse + " bpm · SBP " + o.sbp + " mmHg · SpO₂ " + o.spo2 + "% · RR " + o.rr + "/min · Temp " + o.temp + "°C",
    }));
    (data.mar || []).forEach((m) => events.push({
      at: m.due_at,
      dot: m.status === "held" ? "amber" : "green",
      title: "MAR · " + m.drug + " " + m.dose + " (" + m.status + ")",
      desc: m.reason || ("Scheduled " + (m.route || "PO") + " " + (m.frequency || "OD")),
    }));
    (data.notes || []).forEach((n) => events.push({
      at: n.at,
      dot: "",
      title: (n.kind === "medical" ? "Medical note" : "Nursing note") + " · " + (ROLE_LABELS[n.author_role] || n.author_role),
      desc: n.body,
    }));
    events.sort((a, b) => new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime());

    body.innerHTML =
      '<div class="surface-card pad">' +
        '<h3>Clinical timeline</h3>' +
        (events.length
          ? '<div class="timeline-list">' + events.map((ev) =>
              '<div class="tl-item"><span class="tl-dot ' + esc(ev.dot) + '"></span>' +
              '<div class="tl-time">' + esc(fmtClinicalDate(ev.at)) + '</div>' +
              '<div class="tl-title">' + esc(ev.title) + '</div>' +
              '<div class="tl-desc">' + esc(ev.desc) + '</div></div>'
            ).join("") + '</div>'
          : '<p class="muted">No timeline events yet.</p>') +
      '</div>';
  }
}

function updateLiveNews2Preview() {
  const form = document.getElementById("obsForm");
  const bar = document.getElementById("news2LiveBar");
  if (!form || !bar) return;
  const o = {
    rr: Number(form.rr.value),
    spo2: Number(form.spo2.value),
    spo2_scale: Number(form.spo2_scale.value) === 2 ? 2 : 1,
    oxygen: form.oxygen.value === "true",
    sbp: Number(form.sbp.value),
    pulse: Number(form.pulse.value),
    consciousness: form.consciousness.value || "A",
    temp: Number(form.temp.value),
  };
  if (![o.rr, o.spo2, o.sbp, o.pulse, o.temp].every(Number.isFinite)) return;
  const s = scoreNews2Client(o);
  const chip = (label, v) => '<span class="news2-part ' + (v >= 3 ? "s3" : v === 2 ? "s2" : v === 1 ? "s1" : "") + '">' + label + ': +' + v + '</span>';
  bar.innerHTML =
    '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
      '<span class="news2-badge ' + esc(s.colour) + '">Live NEWS2 ' + s.total + ' · ' + esc(s.risk) + '</span>' +
      (s.total >= 7 ? '<span style="font-size:12px;font-weight:600;color:var(--red-strong)">Urgent medical escalation required</span>' :
       s.total >= 5 ? '<span style="font-size:12px;font-weight:600;color:var(--amber-ink)">Urgent ward doctor review</span>' :
       '<span style="font-size:12px;color:var(--muted)">Routine ward monitoring</span>') +
    '</div>' +
    '<div class="news2-parts">' +
      chip("RR", s.parts.rr) + chip("SpO₂", s.parts.spo2) + chip("O₂", s.parts.oxygen) +
      chip("SBP", s.parts.sbp) + chip("Pulse", s.parts.pulse) + chip("AVPU", s.parts.consciousness) + chip("Temp", s.parts.temp) +
    '</div>';
}

/* ================= I-PASS HANDOVER ================= */
async function loadIpass() {
  const box = document.getElementById("ipassBody");
  if (!box) return;
  const sel = document.getElementById("ipassPatient");
  if (sel && sel.value !== chartId) sel.value = chartId;
  const d = await get("/api/handover/" + encodeURIComponent(chartId));
  if (d.denied) {
    box.innerHTML = '<div class="denied-box">' + ICONS.shieldOff + '<h3>Handover access denied</h3><p>' + esc(d.error) + '</p></div>';
    return;
  }
  const h = d.header || {};
  const obs = d.latest_obs;
  const headStrip = h.name
    ? '<div class="surface-card pad" style="margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">' +
        '<div><strong>' + esc(h.name) + '</strong> <span class="ph-id">' + esc(d.patient_id) + '</span> · <span class="muted">Bed ' + esc(h.bed ?? "—") + ' · ' + esc(h.diagnosis || "") + ' · Consultant: ' + esc(h.consultant || h.attending || "Dr. E. Vance") + '</span></div>' +
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
          (obs ? '<span class="news2-badge ' + esc(obs.colour) + '">NEWS2 ' + obs.news2 + ' · ' + esc(obs.risk) + '</span>' : '') +
          '<button type="button" class="btn secondary xs" data-open-chart="' + esc(d.patient_id) + '">Open full chart</button>' +
        '</div>' +
      '</div>'
    : '';

  box.innerHTML = headStrip +
    '<div class="ipass-grid">' +
      '<article class="ipass-card"><div class="ipass-letter">I</div><div><h3>Illness severity</h3><p>' + esc(d.illness_severity) + '</p></div></article>' +
      '<article class="ipass-card"><div class="ipass-letter">P</div><div><h3>Patient summary</h3><p>' + esc(d.patient_summary) + '</p></div></article>' +
      '<article class="ipass-card"><div class="ipass-letter">A</div><div><h3>Action list</h3>' +
        ((d.action_list || []).length ? '<ul class="ipass-list">' + d.action_list.map((a) => '<li>' + esc(a) + '</li>').join("") + '</ul>' : '<p class="muted">No active actions.</p>') +
      '</div></article>' +
      '<article class="ipass-card"><div class="ipass-letter">S</div><div><h3>Situation awareness &amp; contingency (ward memory)</h3>' +
        ((d.situation_awareness || []).length ? '<ul class="ipass-list">' + d.situation_awareness.map((a) => '<li><strong>' + esc(a) + '</strong></li>').join("") + '</ul>' : '<p class="muted">No active ward rules.</p>') +
      '</div></article>' +
      '<article class="ipass-card"><div class="ipass-letter">S</div><div><h3>Synthesis by receiver</h3><p>' + esc(d.synthesis_by_receiver) + '</p>' +
        '<div style="margin-top:10px"><button type="button" class="btn primary sm" id="ipassAckBtn">' + ICONS.check + ' Confirm repeat-back &amp; sign handover</button></div>' +
      '</div></article>' +
    '</div>';
}

/* ================= WARD MEMORY ================= */
async function loadMemory() {
  const box = document.getElementById("memoryBody");
  if (!box) return;
  const d = await get("/api/rules");
  if (d.denied) {
    box.innerHTML = '<div class="denied-box">' + ICONS.shieldOff + '<h3>Ward memory closed to ' + esc(ROLE_LABELS[getRole()] || getRole()) + '</h3><p>' + esc(d.error) + '</p></div>';
    return;
  }
  const canDecide = getRole() === "physician";
  const askCard =
    '<div class="surface-card pad">' +
      '<h3>Ask the governed ward memory</h3>' +
      '<p class="page-sub" style="margin-bottom:10px">Query approved and proposed ward rules with source bedside citations.</p>' +
      '<form id="askRulesForm" class="inline-form">' +
        '<input name="question" id="askRulesInput" type="search" required placeholder="e.g. When do we hold a beta-blocker?">' +
        '<button type="submit" class="btn primary">Ask memory</button>' +
      '</form>' +
      '<div class="quick-chips">' +
        '<button type="button" class="qchip" data-qchip="beta-blocker">beta-blocker</button>' +
        '<button type="button" class="qchip" data-qchip="NEWS2">NEWS2 escalation</button>' +
        '<button type="button" class="qchip" data-qchip="hold">hold &amp; flag</button>' +
      '</div>' +
      '<div id="askRulesResult" style="margin-top:12px"></div>' +
    '</div>';

  const rulesHtml =
    '<div>' +
      '<div class="section-bar tight"><div><h2>Ward rules (' + (d.rules || []).length + ')</h2><p class="section-sub">' + (canDecide ? 'Signed in as Doctor — you may approve, reject or retire ward rules.' : 'Only a Doctor may approve, reject or retire ward rules.') + '</p></div></div>' +
      '<div class="rule-grid">' +
      (d.rules || []).map((r) => {
        const stCls = r.status === "approved" ? "green" : r.status === "proposed" ? "amber" : "red";
        return '<article class="rule-item">' +
          '<div class="rule-item-head"><span class="badge-pill ' + stCls + '">' + esc(r.status) + '</span><span class="mono muted">Rule #' + r.id + '</span></div>' +
          '<p class="rule-text">' + esc(r.rule_text) + '</p>' +
          '<div class="rule-meta">Source: ' + esc(r.source) + (r.decided_by ? ' · Decided by ' + esc(ROLE_LABELS[r.decided_by] || r.decided_by) : '') + '</div>' +
          (r.reused ? '<div class="rule-reused"><strong>Reused:</strong> ' + esc(r.reused) + '</div>' : '') +
          (canDecide
            ? '<div class="rule-actions">' +
                '<button type="button" class="btn primary xs" data-rule="' + r.id + '" data-decision="approved">Approve</button>' +
                '<button type="button" class="btn ghost xs" data-rule="' + r.id + '" data-decision="rejected">Reject</button>' +
                '<button type="button" class="btn ghost xs" data-rule="' + r.id + '" data-decision="retired">Retire</button>' +
              '</div>'
            : '') +
        '</article>';
      }).join("") +
      '</div>' +
    '</div>';

  box.innerHTML = '<div class="memory-layout">' + askCard + rulesHtml + '</div>';
}

/* ================= EVENT WIRING ================= */
// Sign-in role cards
document.querySelectorAll("[data-login]").forEach((btn) => btn.addEventListener("click", async () => {
  const role = btn.dataset.login;
  syncRoleUI(role);
  const screen = document.getElementById("loginScreen");
  if (screen) screen.hidden = true;
  showToast("Signed in as " + (ROLE_LABELS[role] || role));
  await updateAlertBadges();
  await navigate("board");
}));

// Topbar role switcher
document.getElementById("roleSwitcher")?.addEventListener("change", async (e) => {
  const role = e.target.value;
  syncRoleUI(role);
  showToast("Switched role to " + (ROLE_LABELS[role] || role));
  await updateAlertBadges();
  await navigate(currentView);
});

// Unified navigation clicks (sidebar, mobile tabs, breadcrumbs, inline data-nav buttons)
document.addEventListener("click", async (e) => {
  const navBtn = e.target.closest("[data-nav]");
  if (navBtn) {
    await navigate(navBtn.dataset.nav);
    return;
  }
  const openChart = e.target.closest("[data-open-chart]");
  if (openChart) {
    await window.vesperOpenChart(openChart.dataset.openChart, "summary");
    return;
  }
  const openMar = e.target.closest("[data-open-mar]");
  if (openMar) {
    await window.vesperOpenChart(openMar.dataset.openMar, "mar");
    return;
  }
  const openTasks = e.target.closest("[data-open-tasks]");
  if (openTasks) {
    await window.vesperOpenChart(openTasks.dataset.openTasks, "tasks");
    return;
  }
  const openIpass = e.target.closest("[data-open-ipass]");
  if (openIpass) {
    await navigate("ipass", { patientId: openIpass.dataset.openIpass });
    return;
  }
  const admitBed = e.target.closest("[data-admit-bed]");
  if (admitBed && typeof window.vesperOpenAdmitModal === "function") {
    await window.vesperOpenAdmitModal(Number(admitBed.dataset.admitBed));
    return;
  }
  const escBtn = e.target.closest("[data-escalate]");
  if (escBtn) {
    showToast("Escalated Bed " + escBtn.dataset.bed + " (" + escBtn.dataset.escalate + ", NEWS2 " + escBtn.dataset.score + ") to medical team.");
    await window.vesperOpenChart(escBtn.dataset.escalate, "vitals");
    return;
  }
  const jumpTab = e.target.closest("[data-jump-ctab]");
  if (jumpTab) {
    chartTab = jumpTab.dataset.jumpCtab;
    await loadChart();
    return;
  }
  const vmetric = e.target.closest("[data-vmetric]");
  if (vmetric) {
    vitalsMetric = vmetric.dataset.vmetric;
    document.querySelectorAll(".mpill").forEach((b) => b.classList.toggle("on", b.dataset.vmetric === vitalsMetric));
    const host = document.getElementById("vitalsSvgHost");
    if (host && lastChartData) host.innerHTML = renderVitalsChartSVG(lastChartData.observations || [], vitalsMetric);
    return;
  }
  const qchip = e.target.closest("[data-qchip]");
  if (qchip) {
    const inp = document.getElementById("askRulesInput");
    if (inp) {
      inp.value = qchip.dataset.qchip;
      document.getElementById("askRulesForm")?.requestSubmit();
    }
    return;
  }
  if (e.target.closest("#ipassAckBtn")) {
    showToast("I-PASS handover synthesis confirmed for " + chartId + " by " + (ROLE_LABELS[getRole()] || getRole()) + ".");
    return;
  }
});

// Topbar menu dropdown
document.getElementById("topbarMenuBtn")?.addEventListener("click", (e) => {
  e.stopPropagation();
  const menu = document.getElementById("topbarMenu");
  if (menu) menu.hidden = !menu.hidden;
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".tb-menu-wrap")) {
    const menu = document.getElementById("topbarMenu");
    if (menu) menu.hidden = true;
  }
});
document.getElementById("switchAccountBtn")?.addEventListener("click", () => {
  document.getElementById("topbarMenu").hidden = true;
  document.getElementById("loginScreen").hidden = false;
});

// Mobile More sheet
document.getElementById("moreTabBtn")?.addEventListener("click", () => {
  const sheet = document.getElementById("moreSheet");
  if (sheet) sheet.hidden = false;
});
document.getElementById("moreSheetClose")?.addEventListener("click", () => {
  document.getElementById("moreSheet").hidden = true;
});
document.getElementById("moreSheet")?.addEventListener("click", (e) => {
  if (e.target.id === "moreSheet") e.target.hidden = true;
});
document.getElementById("moreSignInBtn")?.addEventListener("click", () => {
  document.getElementById("moreSheet").hidden = true;
  document.getElementById("loginScreen").hidden = false;
});
document.getElementById("moreResetBtn")?.addEventListener("click", () => {
  document.getElementById("moreSheet").hidden = true;
  document.getElementById("resetBtn")?.click();
});
document.getElementById("boardAdmitBtn")?.addEventListener("click", () => {
  if (typeof window.vesperOpenAdmitModal === "function") window.vesperOpenAdmitModal();
});
document.getElementById("dashRefreshBtn")?.addEventListener("click", () => loadDashboard());

// Chart selectors & subtabs
document.getElementById("chartPatient")?.addEventListener("change", (e) => { chartId = e.target.value; loadChart(); });
document.getElementById("ipassPatient")?.addEventListener("change", (e) => { chartId = e.target.value; loadIpass(); });
document.getElementById("chartTabs")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-ctab]");
  if (!b) return;
  chartTab = b.dataset.ctab;
  loadChart();
});

// Chart body forms & MAR clicks
document.getElementById("chartBody")?.addEventListener("input", (e) => {
  if (e.target.closest("#obsForm")) updateLiveNews2Preview();
});
document.getElementById("chartBody")?.addEventListener("change", (e) => {
  if (e.target.closest("#obsForm")) updateLiveNews2Preview();
});

document.getElementById("chartBody")?.addEventListener("submit", async (e) => {
  if (e.target.id === "obsForm") {
    e.preventDefault();
    const f = e.target;
    const res = await post("/api/patients/" + encodeURIComponent(chartId) + "/vitals", {
      rr: Number(f.rr.value), spo2: Number(f.spo2.value), spo2_scale: Number(f.spo2_scale.value),
      oxygen: f.oxygen.value === "true", sbp: Number(f.sbp.value), pulse: Number(f.pulse.value),
      consciousness: f.consciousness.value, temp: Number(f.temp.value),
    });
    if (res.denied || res.failed || res.error) {
      showToast(res.error || "Could not record observations.");
      return;
    }
    showToast("Observations saved · NEWS2 " + res.news2.total + " (" + res.news2.risk + ")");
    await updateAlertBadges();
    await loadChart();
  }
  if (e.target.id === "noteForm") {
    e.preventDefault();
    const f = e.target;
    const res = await post("/api/patients/" + encodeURIComponent(chartId) + "/notes", { kind: f.kind.value, body: f.body.value });
    if (res.denied || res.failed || res.error) {
      showToast(res.error || "Could not save note.");
      return;
    }
    showToast("Clinical note saved.");
    await loadChart();
  }
});

// MAR Five Rights Dialog
document.getElementById("chartBody")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-mar]");
  if (!b) return;
  pendingMar = { id: b.dataset.mar, status: b.dataset.status, drug: b.dataset.drug || "medicine" };
  const dlg = document.getElementById("marDialog");
  const form = document.getElementById("marForm");
  form.reset();
  const err = document.getElementById("marFormError");
  if (err) { err.hidden = true; err.textContent = ""; }
  const title = document.getElementById("marDialogTitle");
  if (title) title.textContent = "Record " + pendingMar.status + " · " + pendingMar.drug;
  const desc = document.getElementById("marDialogDesc");
  if (desc) desc.textContent = "Confirm all Five Rights for " + chartId + " before recording " + pendingMar.status + ".";
  const req = document.getElementById("marReasonReq");
  if (req) req.textContent = (pendingMar.status === "held" || pendingMar.status === "refused") ? "(required)" : "(optional)";
  dlg.showModal();
});

document.getElementById("marCancel")?.addEventListener("click", () => {
  pendingMar = null;
  document.getElementById("marDialog").close();
});

document.getElementById("marForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!pendingMar) return;
  const form = e.target;
  const err = document.getElementById("marFormError");
  const rights = ["r_patient", "r_drug", "r_dose", "r_route", "r_time"].every((n) => form.elements[n].checked);
  const reason = form.elements.reason.value.trim();
  if (!rights || ((pendingMar.status === "held" || pendingMar.status === "refused") && !reason)) {
    err.hidden = false;
    err.textContent = !rights ? "Confirm all Five Rights before recording." : "A hold or refusal requires a clinical reason.";
    return;
  }
  const res = await post("/api/mar/" + pendingMar.id, { status: pendingMar.status, reason });
  document.getElementById("marDialog").close();
  pendingMar = null;
  if (res.denied || res.failed || res.error) {
    showToast(res.error || "Could not record MAR update.");
    return;
  }
  showToast(res.rule_check || ("Recorded " + res.status + " on MAR."));
  await updateAlertBadges();
  await loadChart();
  const msg = document.getElementById("marMsg");
  if (msg && res.rule_check) { msg.textContent = res.rule_check; msg.hidden = false; }
});

// Ward Memory rule governance & Ask
document.getElementById("memoryBody")?.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-rule]");
  if (!b) return;
  const res = await post("/api/rules/" + b.dataset.rule, { decision: b.dataset.decision });
  if (res.denied || res.error) { showToast(res.error || "Action denied."); return; }
  showToast("Rule #" + b.dataset.rule + " marked " + b.dataset.decision + ".");
  await loadMemory();
});

document.getElementById("memoryBody")?.addEventListener("submit", async (e) => {
  if (e.target.id !== "askRulesForm") return;
  e.preventDefault();
  const question = e.target.question.value;
  const res = await post("/api/rules/ask", { question });
  const box = document.getElementById("askRulesResult");
  if (res.denied || res.failed || res.error) {
    box.innerHTML = '<div class="denied-box" style="padding:16px"><p>' + esc(res.error || "Could not ask ward memory.") + '</p></div>';
    return;
  }
  const cites = (res.citations || []).map((c) =>
    '<div class="rule-reused" style="margin-top:8px"><strong>' + esc(c.rule) + '</strong> · ' + esc(c.source) +
    ' · <span class="badge-pill ' + (c.status === "approved" ? "green" : "amber") + '">' + esc(c.status) + '</span>' +
    (c.reused ? '<br><small>Reused: ' + esc(c.reused) + '</small>' : '') + '</div>'
  ).join("");
  box.innerHTML = '<div class="surface-card pad" style="background:var(--surface-subtle)"><p style="margin:0;font-weight:600">' + esc(res.answer) + '</p>' + cites + '</div>';
});

// Initial boot
(async function bootClinical() {
  const saved = localStorage.getItem("vesper_role");
  if (saved && ROLE_LABELS[saved]) {
    syncRoleUI(saved);
    const screen = document.getElementById("loginScreen");
    if (screen) screen.hidden = true;
  } else {
    syncRoleUI("nurse");
  }
  await get("/api/patients").catch(() => {});
  await updateAlertBadges();
})();
