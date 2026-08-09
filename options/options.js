// NoctRead options — defaults, schedule, per-site overrides, backup import/export.

const DEFAULTS = {
  enabled: true, defaultOn: true, autoSkipDark: true,
  pro: false, licenseKey: "", trialStart: 0,
  brightness: 100, contrast: 100, sepia: 0, grayscale: 0,
  perSite: {}, schedule: { enabled: false, from: "18:00", to: "06:00" }
};

const TRIAL_DAYS = 15;
const TRIAL_MS = TRIAL_DAYS * 24 * 60 * 60 * 1000;
// Dynamic theme is entitled while licensed or within the trial window.
function trialMsLeft() { return cfg.trialStart ? (cfg.trialStart + TRIAL_MS - Date.now()) : 0; }
function trialDaysLeft() { return Math.max(0, Math.ceil(trialMsLeft() / (24 * 60 * 60 * 1000))); }

// The Pro card + trial UI. Keep the upgrade path visible so trial users can buy.
const PRO_ENABLED = true;
// Configure after deploying the Cloudflare Worker (see backend/).
const LICENSE_API = "https://noctread-licenses.noctread.workers.dev";
const BUY_URL = "https://buy.stripe.com/dRmdR9a3R0QKcLngl3co000"; // Stripe Payment Link (LIVE) — must match LANDING_BUY_URL in backend/worker.js

const $ = (id) => document.getElementById(id);
const t = (k, subs) => chrome.i18n.getMessage(k, subs);

// A settings file is untrusted input — hand-edited, truncated, or written by a much
// older version. Object.assign is shallow, so a `"schedule": null` in the file used to
// replace the default object outright and every later render() threw on
// cfg.schedule.enabled. And because the import saved BEFORE rendering, that broken
// value was already in storage: the Options page then died on every open, with no way
// to recover from the UI. So coerce every field to its expected type first.
// Ranges match the popup sliders (brightness/contrast 50-150, sepia/grayscale 0-100).
function numIn(v, min, max, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, Math.round(n)));
}
function boolOr(v, dflt) { return typeof v === "boolean" ? v : dflt; }
function timeOr(v, dflt) { return (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) ? v : dflt; }
function isPlainObject(v) { return !!v && typeof v === "object" && !Array.isArray(v); }

function sanitizeCfg(data) {
  const d = isPlainObject(data) ? data : {};
  const s = isPlainObject(d.schedule) ? d.schedule : {};
  const perSite = {};
  if (isPlainObject(d.perSite)) {
    for (const h of Object.keys(d.perSite)) if (h) perSite[h] = !!d.perSite[h];
  }
  return {
    enabled: boolOr(d.enabled, DEFAULTS.enabled),
    defaultOn: boolOr(d.defaultOn, DEFAULTS.defaultOn),
    autoSkipDark: boolOr(d.autoSkipDark, DEFAULTS.autoSkipDark),
    // Entitlement is never taken from a file; the caller re-earns it from the server.
    pro: false,
    licenseKey: "",
    trialStart: numIn(d.trialStart, 0, Number.MAX_SAFE_INTEGER, DEFAULTS.trialStart),
    brightness: numIn(d.brightness, 50, 150, DEFAULTS.brightness),
    contrast: numIn(d.contrast, 50, 150, DEFAULTS.contrast),
    sepia: numIn(d.sepia, 0, 100, DEFAULTS.sepia),
    grayscale: numIn(d.grayscale, 0, 100, DEFAULTS.grayscale),
    perSite,
    schedule: {
      enabled: boolOr(s.enabled, DEFAULTS.schedule.enabled),
      from: timeOr(s.from, DEFAULTS.schedule.from),
      to: timeOr(s.to, DEFAULTS.schedule.to)
    }
  };
}
const daysStr = (n) => n + " " + t(n === 1 ? "dayUnit" : "daysUnit");
let cfg = { ...DEFAULTS };

async function getCfg() {
  const { settings } = await chrome.storage.sync.get("settings");
  return Object.assign({}, DEFAULTS, settings || {});
}
async function save() { await chrome.storage.sync.set({ settings: cfg }); }

// Ask the license server whether a key is currently valid. Returns true/false;
// throws only on network failure so callers can tell "invalid" from "offline".
async function checkLicense(key) {
  const r = await fetch(LICENSE_API + "/validate", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key })
  });
  const data = await r.json().catch(() => ({}));
  return !!(r.ok && data && data.ok);
}

function renderSites() {
  const list = $("siteList");
  list.innerHTML = "";
  const hosts = Object.keys(cfg.perSite).sort();
  if (!hosts.length) {
    const li = document.createElement("li");
    const s = document.createElement("span"); s.className = "h"; s.style.color = "var(--muted)"; s.textContent = t("optNoOverrides");
    li.appendChild(s);
    list.appendChild(li);
    return;
  }
  for (const h of hosts) {
    const on = cfg.perSite[h];
    const li = document.createElement("li");
    const span = document.createElement("span"); span.className = "h"; span.textContent = h;
    const badge = document.createElement("span"); badge.className = "badge " + (on ? "on" : "off"); badge.textContent = on ? t("badgeOn") : t("badgeOff");
    const toggle = document.createElement("button"); toggle.className = "btn mini"; toggle.textContent = t("btnToggle");
    toggle.addEventListener("click", async () => { cfg.perSite[h] = !cfg.perSite[h]; await save(); renderSites(); });
    const del = document.createElement("button"); del.className = "btn mini"; del.textContent = t("btnRemove");
    del.addEventListener("click", async () => { delete cfg.perSite[h]; await save(); renderSites(); });
    li.append(span, badge, toggle, del);
    list.appendChild(li);
  }
}

function renderDynStatus() {
  const el = $("dynStatus");
  if (!el) return;
  if (cfg.pro) { el.textContent = t("dynStatusPro"); el.className = "badge on"; }
  else if (trialMsLeft() > 0) { el.textContent = t("dynStatusTrial", [String(trialDaysLeft())]); el.className = "badge on"; }
  else { el.textContent = t("dynStatusFilter"); el.className = "badge off"; }
}

function renderPro() {
  const card = document.getElementById("proCard");
  if (card) card.hidden = !PRO_ENABLED;
  if (!PRO_ENABLED) return;
  // Guard every lookup: render() runs inside init(), so one missing element used to
  // throw before any listener was attached and left the whole page inert.
  const badge = $("proBadge");
  if (badge) {
    badge.textContent = cfg.pro ? t("badgePro") : (trialMsLeft() > 0 ? t("badgeTrial") : t("badgeFree"));
    badge.className = "badge " + (cfg.pro || trialMsLeft() > 0 ? "on" : "off");
  }
  const locked = $("proLocked"); if (locked) locked.hidden = cfg.pro;
  const unlocked = $("proUnlocked"); if (unlocked) unlocked.hidden = !cfg.pro;
  const keyInput = $("licenseKey"); if (keyInput) keyInput.value = cfg.licenseKey || "";
  const buy = $("buyLink"); if (buy) buy.href = BUY_URL;

  const tm = $("trialMsg");
  if (tm) {
    if (trialMsLeft() > 0) {
      tm.textContent = t("optTrialActive", [daysStr(trialDaysLeft())]);
    } else {
      tm.textContent = t("optTrialEnded");
    }
  }
}

function render() {
  $("defaultOn").checked = cfg.defaultOn;
  $("autoSkipDark").checked = cfg.autoSkipDark;
  renderDynStatus();
  renderPro();
  $("schedEnabled").checked = cfg.schedule.enabled;
  $("schedFrom").value = cfg.schedule.from;
  $("schedTo").value = cfg.schedule.to;
  renderSites();
}

async function init() {
  cfg = await getCfg();
  render();

  try {
    const v = chrome.runtime.getManifest().version;
    const el = $("version"); if (el) el.textContent = "v" + v;
  } catch (e) {}

  $("defaultOn").addEventListener("change", async (e) => { cfg.defaultOn = e.target.checked; await save(); });
  $("autoSkipDark").addEventListener("change", async (e) => { cfg.autoSkipDark = e.target.checked; await save(); });
  $("schedEnabled").addEventListener("change", async (e) => { cfg.schedule.enabled = e.target.checked; await save(); });
  $("schedFrom").addEventListener("change", async (e) => { cfg.schedule.from = e.target.value; await save(); });
  $("schedTo").addEventListener("change", async (e) => { cfg.schedule.to = e.target.value; await save(); });

  $("clearSites").addEventListener("click", async () => { cfg.perSite = {}; await save(); renderSites(); });

  $("activateBtn").addEventListener("click", async () => {
    // Keys are uppercase and never contain spaces. A paste out of an email often
    // carries a trailing space or a stray line break, and trim() alone let those
    // through as "invalid key", which reads like the purchase failed.
    const key = $("licenseKey").value.trim().toUpperCase().replace(/\s+/g, "");
    const msg = $("proMsg");
    if (!key) { msg.textContent = t("proMsgEnterKey"); return; }
    msg.textContent = t("proMsgChecking");
    try {
      if (await checkLicense(key)) {
        cfg.pro = true; cfg.licenseKey = key; await save(); render();
        msg.textContent = "";
      } else {
        msg.textContent = t("proMsgInvalid");
      }
    } catch (e) {
      msg.textContent = t("proMsgNetwork");
    }
  });

  $("deactivateBtn").addEventListener("click", async () => {
    cfg.pro = false; cfg.licenseKey = ""; await save(); render();
  });

  $("exportBtn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(cfg, null, 2)], { type: "application/json" });
    // Revoking synchronously right after click() can cancel the download before the
    // browser has read the blob; and an anchor outside the document isn't clickable
    // in every engine. Append, click, detach, then revoke on a later tick.
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "noctread-settings.json";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  });

  $("importBtn").addEventListener("click", () => $("importFile").click());
  $("importFile").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const data = JSON.parse(reader.result);
        // Entitlement never comes from the file: a backup with `pro:true` would
        // otherwise be a shareable one-click unlock. Take the key the backup
        // carries (so a legitimate restore keeps working) but re-earn `pro` from
        // the license server. Offline restore lands on free until re-activated.
        const importedKey = (isPlainObject(data) && typeof data.licenseKey === "string")
          ? data.licenseKey.trim() : "";
        const next = sanitizeCfg(data);
        next.licenseKey = importedKey;
        if (importedKey) {
          try { next.pro = await checkLicense(importedKey); } catch (e) { next.pro = false; }
        }
        // Render first: nothing reaches storage until we know the UI survives it.
        cfg = next;
        render();
        await save();
      } catch (err) { alert(t("optInvalidFile")); }
    };
    reader.readAsText(file);
  });
}

init();
