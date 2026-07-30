// NoctRead service worker — defaults, context menu, keyboard shortcuts.
// State lives in chrome.storage.sync; content scripts react to storage changes.

// Dynamic theme (Pro) is the default experience. New users get a 15-day free
// trial of it; when the trial ends without a valid license, NoctRead falls back
// to the free Filter engine. Entitlement = pro OR (now - trialStart < TRIAL_MS).
const TRIAL_DAYS = 15;
const TRIAL_MS = TRIAL_DAYS * 24 * 60 * 60 * 1000;

const DEFAULTS = {
  enabled: true,
  defaultOn: true,
  autoSkipDark: true,
  pro: false,
  licenseKey: "",
  trialStart: 0,         // ms epoch, set on first install → starts the 15-day trial
  brightness: 100,
  contrast: 100,
  sepia: 0,
  grayscale: 0,
  perSite: {},
  schedule: { enabled: false, from: "18:00", to: "06:00" }
};

async function getCfg() {
  const { settings } = await chrome.storage.sync.get("settings");
  return Object.assign({}, DEFAULTS, settings || {});
}
async function setCfg(cfg) {
  await chrome.storage.sync.set({ settings: cfg });
}

chrome.runtime.onInstalled.addListener(async () => {
  // Merge so existing users keep their prefs; start the trial clock once.
  const cfg = await getCfg();
  if (!cfg.trialStart) cfg.trialStart = Date.now(); // begin the 15-day dynamic trial
  await setCfg(cfg);

  try { await chrome.contextMenus.removeAll(); } catch (e) {}
  chrome.contextMenus.create({
    id: "toggle-site",
    title: chrome.i18n.getMessage("ctxToggleSite"),
    contexts: ["page", "action"]
  });
  chrome.contextMenus.create({
    id: "toggle-global",
    title: chrome.i18n.getMessage("ctxToggleGlobal"),
    contexts: ["action"]
  });
});

// Cross-origin CSS fetch for the dynamic engine (content-script fetch is CORS-bound;
// the service worker has extension host permissions). Returns the raw stylesheet text.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "noctread-fetch-css" && msg.url) {
    fetch(msg.url)
      .then((r) => r.text())
      .then((text) => sendResponse({ ok: true, text }))
      .catch(() => sendResponse({ ok: false }));
    return true; // async response
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === "toggle-global") return toggleGlobal();
  if (info.menuItemId === "toggle-site" && tab && tab.url) return toggleSite(tab.url);
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === "toggle-global") return toggleGlobal();
  if (command === "toggle-site") {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url) return toggleSite(tab.url);
  }
  if (command === "toggle-reader") {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.id) {
      try { await chrome.tabs.sendMessage(tab.id, { type: "noctread-toggle-reader" }); } catch (e) {}
    }
  }
});

async function toggleGlobal() {
  const cfg = await getCfg();
  cfg.enabled = !cfg.enabled;
  await setCfg(cfg);
}

async function toggleSite(url) {
  let host;
  try { host = new URL(url).hostname; } catch (e) { return; }
  const cfg = await getCfg();
  const current = Object.prototype.hasOwnProperty.call(cfg.perSite, host)
    ? cfg.perSite[host]
    : cfg.defaultOn;
  cfg.perSite[host] = !current;
  await setCfg(cfg);
}
