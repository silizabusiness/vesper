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
      phase = "seeded";
      overlay = [];
      stableIds.clear();
      stableSeq = 0;
      const rec = lookup("*", role, "POST", "/api/reset") || lookup("seeded", "physician", "GET", "/api/state");
      return jsonResponse(200, rec ? rec.body : { phase: "seeded" });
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
    if (method === "GET" && apiPath === "/api/ledger" && body.rows) {
      body.rows = mergedLedger(body.rows);
    }
    return jsonResponse(rec.status || 200, body);
  };
})();
