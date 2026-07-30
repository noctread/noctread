// NoctRead dynamic engine — orchestrator (Phase 2).
// Runs whenever the user is entitled to it — licensed (pro) or inside the 15-day
// trial; see dynamicOn(). Applies an anti-flash dark base at document_start, then
// a per-selector override built from the page's stylesheets. Coexists with the
// filter engine (inject.js), which stands down whenever this engine is entitled.

(function () {
  if (window.__noctreadEngineInit) return;
  window.__noctreadEngineInit = true;
  if (window.__noctreadDebug === undefined) window.__noctreadDebug = false; // set true to log detection decisions

  // Phase 5: the engine now runs in every frame. The TOP frame owns the decision
  // (per-site rules, schedule, already-dark detection all belong to the top URL);
  // sub-frames don't decide for themselves — they ask the top frame over
  // postMessage and mirror its active/inactive state onto their own document.
  var IS_TOP = (window.top === window);
  var MSG = "noctread-frame";              // postMessage marker

  var BASE_ID = "noctread-dyn-base";
  var OUT_ID = "noctread-dynamic";
  var HOST = location.hostname || "(local)";

  var TRIAL_MS = 15 * 24 * 60 * 60 * 1000; // 15-day dynamic-theme trial
  var DEFAULTS = {
    enabled: true, defaultOn: true, autoSkipDark: true,
    pro: false, trialStart: 0,
    perSite: {}, schedule: { enabled: false, from: "18:00", to: "06:00" }
  };
  function merge(s) { return Object.assign({}, DEFAULTS, s || {}); }

  // Is the user entitled to the dynamic (Pro) engine right now?
  // True while licensed, or during the 15-day trial. Otherwise the free filter
  // engine (inject.js) takes over.
  function dynamicOn(cfg) {
    if (cfg.pro) return true;
    if (!cfg.trialStart) return false;
    return (Date.now() - cfg.trialStart) < TRIAL_MS;
  }

  function withinSchedule(s) {
    if (!s || !s.enabled) return true;
    var now = new Date(), cur = now.getHours() * 60 + now.getMinutes();
    var f = String(s.from).split(":").map(Number), t = String(s.to).split(":").map(Number);
    var a = f[0] * 60 + f[1], b = t[0] * 60 + t[1];
    if (a === b) return true;
    return a < b ? (cur >= a && cur < b) : (cur >= a || cur < b);
  }
  // Exact dark-theme class tokens only (NOT suffixes like "sidebar-dark", which
  // are common on LIGHT pages and used to cause false "already dark" detection).
  var DARK_CLASS = { "dark": 1, "theme-dark": 1, "dark-theme": 1, "darkmode": 1, "dark-mode": 1, "night": 1, "nightmode": 1, "night-mode": 1 };
  function hasDarkClass() {
    var toks = (((document.documentElement.className || "") + " " +
                 (document.body ? document.body.className : "")).toLowerCase()).split(/\s+/);
    for (var i = 0; i < toks.length; i++) if (DARK_CLASS[toks[i]]) return true;
    return false;
  }

  function siteSaysDark() {
    // Neutralize our own base (which sets color-scheme:dark) so we read the
    // SITE's real color-scheme, not our influence. No paint happens before restore.
    var base = document.getElementById(BASE_ID);
    var saved = base ? base.textContent : null;
    if (base) base.textContent = "";
    var result = false;
    try {
      var cs = getComputedStyle(document.documentElement).colorScheme || "";
      if (/\bdark\b/.test(cs) && !/\blight\b/.test(cs)) result = true;
      else if (hasDarkClass()) result = true;
    } catch (e) {}
    if (base && saved) base.textContent = saved;
    return result;
  }
  function isActive(cfg) {
    if (!cfg.enabled || !dynamicOn(cfg)) return false;
    if (document.documentElement.getAttribute("data-noctread-reading") === "1") return false;
    if (!withinSchedule(cfg.schedule)) return false;
    var explicit = Object.prototype.hasOwnProperty.call(cfg.perSite, HOST);
    if (explicit && cfg.perSite[HOST] === true) return true;   // user forced on
    if (explicit && cfg.perSite[HOST] === false) return false;
    if (!cfg.defaultOn) return false;
    if (cfg.autoSkipDark && siteSaysDark()) return false;
    return true;
  }

  function ensure(id) {
    var el = document.getElementById(id);
    if (!el) { el = document.createElement("style"); el.id = id; (document.head || document.documentElement).appendChild(el); }
    return el;
  }
  function remove(id) { var el = document.getElementById(id); if (el) el.remove(); }

  function baseCSS() {
    // Floor colors + native-control darkening, so anything not covered by the
    // override still reads as dark (and no white flash at start).
    // background-image:none strips light page textures set via the old HTML
    // `background="..gif"` attribute or a plain url() (e.g. paulgraham.com's tiled
    // beige gif), which paint over our dark color. Stylesheet-driven backgrounds
    // the override recolors still win: the override sheet is inserted AFTER base.
    return "html{background-color:#141414 !important;background-image:none !important;color:#e6e6e6 !important;color-scheme:dark !important;}" +
           "body{background-color:#141414 !important;background-image:none !important;color:#e6e6e6 !important;}" +
           "::placeholder{color:#8a8a8a !important;opacity:1 !important;}";
  }

  var running = false, queued = false;
  function rebuildAndApply() {
    if (running) { queued = true; return; }
    running = true;
    window.NoctReadCss.rebuild().then(function (css) {
      var out = document.getElementById(OUT_ID);
      if (out) out.textContent = css || "";
      running = false;
      // DOM safety net: fix inline/JS colors + low-contrast text (Phase 4)
      if (window.NoctReadDom) window.NoctReadDom.start();
      if (queued) { queued = false; rebuildAndApply(); }
    }).catch(function () { running = false; });
  }

  // Mirror an active/inactive decision onto THIS frame's document. Shared by the
  // top frame (which computes `act` itself) and sub-frames (which are told `act`
  // by the top frame). Re-runnable: rebuild each time to catch late stylesheets.
  var lastAct = null;
  var lastCfg = null;      // last settings the top frame decided on; used by the schedule tick
  function applyAct(act) {
    lastAct = act;
    if (!act) { if (window.NoctReadDom) window.NoctReadDom.stop(); remove(BASE_ID); remove(OUT_ID); return; }
    ensure(BASE_ID).textContent = baseCSS();   // instant dark base (anti-flash)
    ensure(OUT_ID);                            // override sheet (filled async)
    rebuildAndApply();
  }

  // Push the current state down to direct child frames (they re-push to their own
  // children, so it propagates through nesting). Sub-frames that load later pull it
  // themselves via queryTop(), so this is best-effort, not the only path.
  function broadcastToFrames(act) {
    for (var i = 0; i < window.frames.length; i++) {
      try { window.frames[i].postMessage({ __nr: MSG, state: !!act }, "*"); } catch (e) {}
    }
  }

  function apply(cfg) {   // top frame only
    lastCfg = cfg;
    var act = isActive(cfg);
    if (window.__noctreadDebug) {
      var base = document.getElementById(BASE_ID); var saved = base ? base.textContent : null;
      if (base) base.textContent = "";
      var cs = ""; try { cs = getComputedStyle(document.documentElement).colorScheme; } catch (e) {}
      if (base && saved) base.textContent = saved;
      console.log("[NoctRead-dyn]", HOST, "active:", act, "| entitled:", dynamicOn(cfg), "| siteSaysDark:", siteSaysDark(), "| colorScheme:", cs, "| htmlClass:", document.documentElement.className);
    }
    applyAct(act);
    broadcastToFrames(act);
  }

  function queryTop() {   // sub-frame: ask the top frame for the current state
    try { window.top.postMessage({ __nr: MSG, q: 1 }, "*"); } catch (e) {}
  }

  // Messaging: top answers queries; sub-frames receive + mirror + re-propagate.
  window.addEventListener("message", function (e) {
    var d = e.data;
    if (!d || d.__nr !== MSG) return;
    // Only the two windows that legitimately drive this frame may set its state:
    // the parent (broadcastToFrames) and the top frame (reply to queryTop). Without
    // this, any script — including the page's own — could forge a state message and
    // switch the theme off in a frame.
    if (!IS_TOP && "state" in d && e.source !== window.parent && e.source !== window.top) return;
    if (IS_TOP) {
      if (d.q) { try { e.source.postMessage({ __nr: MSG, state: !!lastAct }, "*"); } catch (err) {} }
      return;   // top never takes state from anyone — it is the source of truth
    }
    if ("state" in d) { applyAct(!!d.state); broadcastToFrames(!!d.state); }
  });

  if (IS_TOP) {
    function refresh() {
      try { chrome.storage.sync.get("settings", function (d) { apply(merge(d && d.settings)); }); }
      catch (e) {}
    }
    refresh(); // document_start: base applies immediately if dynamic+active
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", refresh, { once: true });
    }
    window.addEventListener("load", refresh, { once: true });
    // catch late-injected stylesheets a couple of times
    [600, 1800].forEach(function (d) { setTimeout(refresh, d); });
    // Night schedule boundary. isActive() consults withinSchedule(), which depends
    // purely on wall-clock time — no storage event fires at 18:00 — so without this
    // tick an already-open tab would never darken when the schedule starts (or
    // lighten when it ends). inject.js has carried the same tick for the filter
    // engine all along; the dynamic engine was missing it entirely, so Pro/trial
    // users with a schedule only saw it take effect on their next navigation.
    // Guarded on schedule.enabled so the default config costs nothing.
    setInterval(function () {
      if (lastCfg && lastCfg.schedule && lastCfg.schedule.enabled) refresh();
    }, 60000);
    try {
      chrome.storage.onChanged.addListener(function (changes, area) {
        if ((area === "sync" || area === "local") && changes.settings) apply(merge(changes.settings.newValue));
      });
    } catch (e) {}
  } else {
    // Sub-frame: pull the state now and retry while the top frame boots; also
    // re-pull whenever settings change (the top's decision may have flipped).
    queryTop();
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", queryTop, { once: true });
    }
    window.addEventListener("load", queryTop, { once: true });
    [300, 900, 2000].forEach(function (d) { setTimeout(queryTop, d); });
    try {
      chrome.storage.onChanged.addListener(function (changes, area) {
        if ((area === "sync" || area === "local") && changes.settings) queryTop();
      });
    } catch (e) {}
  }
})();
