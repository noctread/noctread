// NoctRead popup — reads/writes settings; live-updates active tab via storage.

// Keep in sync with background.js DEFAULTS. Must carry the Pro/dynamic/trial keys
// so a "Reset" of the visual sliders never drops them from storage.
const DEFAULTS = {
  enabled: true, defaultOn: true, autoSkipDark: true,
  pro: false, licenseKey: "", trialStart: 0,
  brightness: 100, contrast: 100, sepia: 0, grayscale: 0,
  perSite: {}, schedule: { enabled: false, from: "18:00", to: "06:00" }
};

const TRIAL_MS = 15 * 24 * 60 * 60 * 1000;
function trialMsLeft() { return cfg.trialStart ? (cfg.trialStart + TRIAL_MS - Date.now()) : 0; }
function dynamicOn() { return cfg.pro || trialMsLeft() > 0; }

const $ = (id) => document.getElementById(id);
const t = (k, subs) => chrome.i18n.getMessage(k, subs);
// "3 days" / "1 day" localized, for trial countdowns.
const daysStr = (n) => n + " " + t(n === 1 ? "dayUnit" : "daysUnit");
const SLIDERS = ["brightness", "contrast", "sepia", "grayscale"];
let cfg = { ...DEFAULTS };
let host = null;

async function getCfg() {
  const { settings } = await chrome.storage.sync.get("settings");
  return Object.assign({}, DEFAULTS, settings || {});
}
async function save() { await chrome.storage.sync.set({ settings: cfg }); }

function currentSiteOn() {
  if (!host) return cfg.defaultOn;
  return Object.prototype.hasOwnProperty.call(cfg.perSite, host) ? cfg.perSite[host] : cfg.defaultOn;
}

function render() {
  $("enabled").checked = cfg.enabled;
  document.body.classList.toggle("disabled", !cfg.enabled);
  for (const k of SLIDERS) {
    $(k).value = cfg[k];
    $(k + "Val").textContent = cfg[k] + "%";
  }
  $("host").textContent = host || t("popupThisPage");
  const on = currentSiteOn();
  const btn = $("toggleSite");
  btn.textContent = on ? t("popupDisableSite") : t("popupEnableSite");
  btn.classList.toggle("off", !on);
  renderTrial();
}

function renderTrial() {
  const b = $("trialBanner");
  if (b) {
    const left = trialMsLeft();
    if (cfg.pro) { b.hidden = true; }
    else if (left > 0) {
      const d = Math.max(1, Math.ceil(left / 86400000));
      b.className = "trial-banner";
      b.textContent = t("popupTrialActive", [daysStr(d)]);
      b.hidden = false;
    } else {
      b.className = "trial-banner ended";
      b.textContent = t("popupTrialEnded");
      b.hidden = false;
    }
  }
  // The dynamic engine ignores these filter sliders, so flag them while it's active.
  const hint = $("ctrlHint");
  if (hint) hint.hidden = !dynamicOn();
}

async function init() {
  cfg = await getCfg();
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url && /^https?:/.test(tab.url)) host = new URL(tab.url).hostname;
  } catch (e) {}
  render();

  $("enabled").addEventListener("change", async (e) => {
    cfg.enabled = e.target.checked; await save(); render();
  });

  for (const k of SLIDERS) {
    $(k).addEventListener("input", (e) => {
      cfg[k] = Number(e.target.value);
      $(k + "Val").textContent = cfg[k] + "%";
    });
    $(k).addEventListener("change", save);
  }

  $("toggleSite").addEventListener("click", async () => {
    if (!host) return;
    cfg.perSite[host] = !currentSiteOn();
    await save(); render();
  });

  $("reset").addEventListener("click", async () => {
    // Reset only the visual sliders; keep everything else (Pro, license,
    // per-site overrides, schedule, defaults) exactly as it was.
    for (const k of SLIDERS) cfg[k] = DEFAULTS[k];
    await save(); render();
  });

  $("reader").addEventListener("click", async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab && tab.id) await chrome.tabs.sendMessage(tab.id, { type: "noctread-toggle-reader" });
      window.close();
    } catch (e) {}
  });

  $("openOptions").addEventListener("click", (e) => {
    e.preventDefault(); chrome.runtime.openOptionsPage();
  });
}

init();
