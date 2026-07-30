// NoctRead content engine — universal dark/night theme via CSS filters.
// Inverts the page + hue-rotate, then re-inverts media so images/video look normal.
// Auto-skips sites that are ALREADY dark (so it never turns a dark UI light),
// unless the user explicitly enabled this site.

(function () {
  if (window.top !== window) return; // top frame; the root filter covers iframes visually

  const STYLE_ID = "noctread-style";
  const HOST = location.hostname || "(local)";

  const TRIAL_MS = 15 * 24 * 60 * 60 * 1000; // 15-day dynamic-theme trial
  const DEFAULTS = {
    enabled: true,
    defaultOn: true,
    autoSkipDark: true,   // don't invert sites that are already dark
    pro: false, trialStart: 0,
    brightness: 100, contrast: 100, sepia: 0, grayscale: 0,
    perSite: {},
    schedule: { enabled: false, from: "18:00", to: "06:00" }
  };

  // The dynamic (Pro) engine owns the page while licensed or in the 15-day trial;
  // this filter engine only runs once that entitlement lapses.
  function dynamicOn(cfg) {
    if (cfg.pro) return true;
    if (!cfg.trialStart) return false;
    return (Date.now() - cfg.trialStart) < TRIAL_MS;
  }

  let pageIsDark = null;   // null = unknown yet
  let lastCfg = null;

  function merge(s) { return Object.assign({}, DEFAULTS, s || {}); }

  function withinSchedule(s) {
    if (!s || !s.enabled) return true;
    const now = new Date();
    const cur = now.getHours() * 60 + now.getMinutes();
    const [fh, fm] = String(s.from).split(":").map(Number);
    const [th, tm] = String(s.to).split(":").map(Number);
    const start = fh * 60 + fm, end = th * 60 + tm;
    if (start === end) return true;
    return start < end ? (cur >= start && cur < end) : (cur >= start || cur < end);
  }

  function hasExplicitOn(cfg) {
    return Object.prototype.hasOwnProperty.call(cfg.perSite, HOST) && cfg.perSite[HOST] === true;
  }

  function isActive(cfg) {
    if (!cfg.enabled) return false;
    if (!withinSchedule(cfg.schedule)) return false;
    if (Object.prototype.hasOwnProperty.call(cfg.perSite, HOST)) return !!cfg.perSite[HOST];
    return !!cfg.defaultOn;
  }

  // ---- luminance detection (so we don't invert already-dark sites) ----
  function parseColor(c) {
    if (!c) return null;
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(",").map((x) => parseFloat(x));
    return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] };
  }
  function lum(c) { return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255; }
  function colorOf(el) { if (!el) return null; return parseColor(getComputedStyle(el).backgroundColor); }

  // Sample the page's real background luminance at several points + body + html.
  // (Caller neutralizes our own style first so we read the SITE's true colors.)
  function sampleLum() {
    const pts = [[0.5, 0.5], [0.5, 0.25], [0.25, 0.5], [0.75, 0.5], [0.5, 0.75]];
    const lums = [];
    for (const [fx, fy] of pts) {
      let el = null;
      try { el = document.elementFromPoint(Math.floor(innerWidth * fx), Math.floor(innerHeight * fy)); } catch (e) {}
      while (el && el.tagName !== "HTML") {
        const c = colorOf(el);
        if (c && c.a >= 0.5) { lums.push(lum(c)); break; }
        el = el.parentElement;
      }
    }
    const bodyC = colorOf(document.body); if (bodyC && bodyC.a >= 0.5) lums.push(lum(bodyC));
    const htmlC = colorOf(document.documentElement); if (htmlC && htmlC.a >= 0.5) lums.push(lum(htmlC));
    if (!lums.length) return null;
    return lums.reduce((s, v) => s + v, 0) / lums.length;
  }

  // Exact dark-theme class tokens only (NOT suffixes like "sidebar-dark", which
  // are common on LIGHT pages and caused false "already dark" detection).
  const DARK_CLASS = { "dark": 1, "theme-dark": 1, "dark-theme": 1, "darkmode": 1, "dark-mode": 1, "night": 1, "nightmode": 1, "night-mode": 1 };
  function siteSaysDark() {
    try {
      const cs = getComputedStyle(document.documentElement).colorScheme || "";
      if (/\bdark\b/.test(cs) && !/\blight\b/.test(cs)) return true;
      const toks = ((document.documentElement.className || "") + " " +
                   (document.body ? document.body.className : "")).toLowerCase().split(/\s+/);
      for (let i = 0; i < toks.length; i++) if (DARK_CLASS[toks[i]]) return true;
    } catch (e) {}
    return false;
  }

  function refreshDarkDetection() {
    // 1) class / color-scheme signal (catches Discord's html.theme-dark)
    let dark = siteSaysDark();
    let L = null;
    if (!dark) {
      // 2) luminance: neutralize our override so we read the SITE's real bg
      const style = document.getElementById(STYLE_ID);
      const saved = style ? style.textContent : null;
      if (style) style.textContent = "";
      L = sampleLum();
      if (style && saved) style.textContent = saved;
      if (L !== null) dark = L < 0.35;
    }
    pageIsDark = dark;
    if (window.__noctreadDebug) console.log("[NoctRead] detect", HOST, "| siteSaysDark:", siteSaysDark(), "| lum:", L, "| -> pageIsDark:", pageIsDark);
    if (lastCfg) apply(lastCfg);
  }

  // Set to true to log detection decisions in the console while debugging.
  window.__noctreadDebug = false;

  function buildCSS(cfg) {
    const f = `invert(1) hue-rotate(180deg) brightness(${cfg.brightness}%) contrast(${cfg.contrast}%) sepia(${cfg.sepia}%) grayscale(${cfg.grayscale}%)`;
    return `
      html { background: #fff !important; }
      /* Make native UI the filter can't reach (select dropdowns, date pickers,
         scrollbars) render dark instead of stark white. */
      html { color-scheme: dark !important; }
      html { -webkit-filter: ${f} !important; filter: ${f} !important; }
      html img, html video, html picture, html canvas, html svg,
      html iframe, html embed, html object,
      html [style*="background-image"], html [style*="background:url"] {
        -webkit-filter: invert(1) hue-rotate(180deg) !important;
        filter: invert(1) hue-rotate(180deg) !important;
      }
    `;
  }

  function shouldApply(cfg) {
    if (dynamicOn(cfg)) return false; // dynamic engine (Pro/trial) handles it
    if (document.documentElement.getAttribute("data-noctread-reading") === "1") return false;
    if (!isActive(cfg)) return false;
    if (hasExplicitOn(cfg)) return true;            // user forced this site on
    if (cfg.autoSkipDark && pageIsDark === true) return false; // already-dark site
    return true;
  }

  function apply(cfg) {
    lastCfg = cfg;
    let style = document.getElementById(STYLE_ID);
    if (!shouldApply(cfg)) { if (style) style.textContent = ""; return; }
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      (document.head || document.documentElement).appendChild(style);
    }
    style.textContent = buildCSS(cfg);
  }

  function refresh() {
    try { chrome.storage.sync.get("settings", (data) => apply(merge(data && data.settings))); }
    catch (e) {}
  }

  window.__noctreadRefresh = refresh;

  // Initial paint (assume light → no flash on the common case)
  refresh();

  // Detect already-dark sites once styles have loaded (a few passes for async themes)
  function scheduleDetection() { [0, 400, 1200, 2500].forEach((d) => setTimeout(refreshDarkDetection, d)); }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scheduleDetection, { once: true });
  } else { scheduleDetection(); }
  window.addEventListener("load", refreshDarkDetection, { once: true });

  // Live updates
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if ((area === "sync" || area === "local") && changes.settings) apply(merge(changes.settings.newValue));
    });
  } catch (e) {}

  // Re-evaluate every minute ONLY while a night schedule is set. The schedule
  // flips purely on wall-clock time — nothing writes to storage at 18:00 — so
  // without a tick an already-open tab would never cross the boundary. This used
  // to run unconditionally, which meant a pointless wake-up per minute in every
  // tab for the default configuration, where no schedule exists at all.
  setInterval(function () {
    if (lastCfg && lastCfg.schedule && lastCfg.schedule.enabled) refresh();
  }, 60000);
})();
