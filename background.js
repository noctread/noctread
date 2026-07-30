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
//
// SECURITY: this worker is not bound by CORS and holds <all_urls>, so it can reach
// addresses the requesting page never could. The URL comes from a page's own
// <link href>, which the page fully controls — so without the checks below any
// website could use NoctRead as a relay to read internal or loopback addresses.
// We therefore accept only public http(s) origins, cap the body, and time out.
const CSS_FETCH_TIMEOUT_MS = 10000;
const CSS_MAX_BYTES = 2 * 1024 * 1024;

// Literal loopback / private / link-local hosts. Note this is a best-effort check
// on the hostname as written: it does not resolve DNS, so a public name pointing at
// a private IP still gets through. That is a much narrower hole than an open relay,
// and closing it would need a resolver the extension platform does not offer.
function isPrivateHost(h) {
  const host = h.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "::1" || host === "0.0.0.0") return true;
  if (/^fc|^fd/.test(host) || host.startsWith("fe80:")) return true;   // ULA / link-local v6
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;                              // link-local v4
  return false;
}

function isFetchableCssUrl(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { return false; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;  // no file:, data:, chrome:
  if (isPrivateHost(u.hostname)) return false;
  return true;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "noctread-fetch-css" && msg.url) {
    // Only content scripts running in a tab may ask for this.
    if (!sender || !sender.tab) { sendResponse({ ok: false }); return false; }
    if (!isFetchableCssUrl(msg.url)) { sendResponse({ ok: false }); return false; }

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), CSS_FETCH_TIMEOUT_MS);
    fetch(msg.url, { signal: ctl.signal, credentials: "omit", redirect: "follow" })
      .then((r) => {
        const len = Number(r.headers.get("content-length") || 0);
        if (len > CSS_MAX_BYTES) throw new Error("too large");
        return r.text();
      })
      .then((text) => {
        if (text.length > CSS_MAX_BYTES) throw new Error("too large");
        sendResponse({ ok: true, text });
      })
      .catch(() => sendResponse({ ok: false }))
      .finally(() => clearTimeout(timer));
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

// Every toggle is a read-modify-write against chrome.storage.sync with awaits in
// between. Two shortcut presses in quick succession used to interleave — the second
// read could land before the first write, so one press was silently swallowed.
// Chaining them onto a single queue makes each toggle see the previous result.
let cfgQueue = Promise.resolve();
function updateCfg(mutate) {
  cfgQueue = cfgQueue.then(async () => {
    const cfg = await getCfg();
    mutate(cfg);
    await setCfg(cfg);
  }).catch(() => {});   // never let one failure poison the queue
  return cfgQueue;
}

function toggleGlobal() {
  return updateCfg((cfg) => { cfg.enabled = !cfg.enabled; });
}

function toggleSite(url) {
  let host;
  try { host = new URL(url).hostname; } catch (e) { return Promise.resolve(); }
  return updateCfg((cfg) => {
    const current = Object.prototype.hasOwnProperty.call(cfg.perSite, host)
      ? cfg.perSite[host]
      : cfg.defaultOn;
    cfg.perSite[host] = !current;
  });
}
