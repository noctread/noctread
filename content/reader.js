// NoctRead Reading Mode — declutters the page into a clean, typographic reader.
// Original lightweight extraction heuristic (no third-party readability lib).
// Renders inside a Shadow DOM so the page's CSS can't leak in or out.

(function () {
  if (window.top !== window) return; // top frame only
  if (window.__noctreadReaderInit) return;
  window.__noctreadReaderInit = true;

  const t = (k) => chrome.i18n.getMessage(k) || k;
  const HOST_ID = "noctread-reader-host";
  const TOAST_ID = "noctread-reader-toast";
  const PREF_KEY = "readerPrefs";
  const DEFAULT_PREFS = { theme: "sepia", fontSize: 20, lineHeight: 1.6, width: 720, font: "serif" };

  const THEMES = {
    paper: { bg: "#f7f5ef", fg: "#1b1b1b", muted: "#6b6b6b", bar: "#ece8de" },
    sepia: { bg: "#f1e7d0", fg: "#4a3b29", muted: "#8a7657", bar: "#e6d9bd" },
    night: { bg: "#14171f", fg: "#c9d1e0", muted: "#8893a8", bar: "#1d2330" }
  };

  // ---------- Article extraction (original heuristic) ----------
  const NOISE_SEL = "nav, aside, footer, header, [role='navigation'], [role='banner']";
  function textLen(el) { return ((el && el.textContent) || "").trim().length; }
  function linkDensity(el) {
    const total = textLen(el);
    if (!total) return 0;
    let linked = 0;
    el.querySelectorAll("a").forEach((a) => { linked += textLen(a); });
    return linked / total;
  }

  function pickContainer() {
    const counts = new Map();
    document.querySelectorAll("p").forEach((p) => {
      const len = p.textContent.trim().length;
      if (len < 25) return;
      const par = p.parentElement;
      if (!par) return;
      if (par.closest(NOISE_SEL)) return;
      counts.set(par, (counts.get(par) || 0) + len);
    });

    let best = null, score = 0;
    counts.forEach((v, k) => { if (v > score) { score = v; best = k; } });

    // Fallback for <p>-less pages (old <font>/<br> layouts, e.g. paulgraham.com):
    // score block containers by the length of their DIRECT text nodes.
    if (!best) {
      document.querySelectorAll("body, div, td, table, section, article, main, font, blockquote").forEach((el) => {
        if (el.closest(NOISE_SEL)) return;
        let direct = 0;
        el.childNodes.forEach((n) => { if (n.nodeType === 3) direct += n.textContent.trim().length; });
        if (direct >= 200 && linkDensity(el) < 0.5 && direct > score) { score = direct; best = el; }
      });
      // last resort: the single element with the most low-link text on the page
      if (!best) {
        document.querySelectorAll("body *").forEach((el) => {
          if (el.closest(NOISE_SEL)) return;
          const len = textLen(el);
          if (len > score && linkDensity(el) < 0.5) { score = len; best = el; }
        });
      }
      return best;
    }

    // Climb toward the wrapper that holds clearly more article text — captures the
    // lead/intro paragraphs that live in a sibling block above the biggest section
    // (fixes Wikipedia opening mid-article). Bounded: stop at body / noise / link-heavy.
    while (best && best.parentElement) {
      const up = best.parentElement;
      if (up === document.body || up === document.documentElement) break;
      if (up.closest("nav, aside, footer")) break;
      const upLen = textLen(up);
      if (upLen > score * 1.3 && linkDensity(up) < 0.4) { best = up; score = upLen; }
      else break;
    }
    return best;
  }

  const KEEP = new Set(["P","H1","H2","H3","H4","H5","H6","UL","OL","LI","BLOCKQUOTE",
    "PRE","CODE","FIGURE","FIGCAPTION","IMG","PICTURE","A","B","I","STRONG","EM","BR","HR","TABLE","THEAD","TBODY","TR","TD","TH","SPAN"]);
  const DROP = "script, style, noscript, iframe, form, button, input, nav, aside, svg, video, [aria-hidden='true'], .ad, .ads, [class*='share'], [class*='comment'], [class*='related'], [class*='promo']";

  // Lazy-loaded images keep their real URL in data-src/data-srcset (or srcset),
  // leaving src blank. Promote those so the reader shows the image, not a blank.
  function unlazyImages(root) {
    root.querySelectorAll("img").forEach((img) => {
      const ds = img.getAttribute("data-src") || img.getAttribute("data-original") || img.getAttribute("data-lazy-src");
      if (ds && !img.getAttribute("src")) img.setAttribute("src", ds);
      const dss = img.getAttribute("data-srcset") || img.getAttribute("data-lazy-srcset");
      if (dss && !img.getAttribute("srcset")) img.setAttribute("srcset", dss);
      img.removeAttribute("loading");
    });
  }

  // Old <br>-separated layouts (no <p>) read as a wall of text. Within each block
  // that holds a double <br>, split runs of 2+ consecutive <br> into real paragraphs
  // so typography/spacing kick in. Single <br> line breaks are preserved.
  function normalizeBreaks(root) {
    const parents = new Set();
    root.querySelectorAll("br + br").forEach((br) => { if (br.parentNode) parents.add(br.parentNode); });
    parents.forEach((parent) => {
      const groups = [];
      let cur = [], brRun = 0;
      Array.from(parent.childNodes).forEach((node) => {
        if (node.nodeType === 1 && node.tagName === "BR") { brRun++; return; }
        if (node.nodeType === 3 && !node.textContent.trim()) return; // whitespace between <br>
        if (brRun >= 2 && cur.length) { groups.push(cur); cur = []; }
        else if (brRun === 1 && cur.length) { cur.push(document.createElement("br")); } // keep single break
        brRun = 0;
        cur.push(node);
      });
      if (cur.length) groups.push(cur);
      if (groups.length <= 1) return; // nothing to split
      const frag = document.createDocumentFragment();
      groups.forEach((g) => {
        const p = document.createElement("p");
        g.forEach((n) => p.appendChild(n)); // moves the node out of parent
        if (p.textContent.trim() || p.querySelector("img")) frag.appendChild(p);
      });
      parent.textContent = ""; // drop leftover stray <br>/whitespace
      parent.appendChild(frag);
    });
  }

  function sanitize(node) {
    const clone = node.cloneNode(true);
    unlazyImages(clone);
    clone.querySelectorAll(DROP).forEach((el) => el.remove());
    normalizeBreaks(clone);
    const walker = document.createTreeWalker(clone, NodeFilter.SHOW_ELEMENT, null);
    const toUnwrap = [];
    let el = walker.currentNode;
    while (el) {
      if (el !== clone && !KEEP.has(el.tagName)) toUnwrap.push(el);
      el = walker.nextNode();
    }
    // unwrap unknown tags (keep their children), strip noisy attributes
    toUnwrap.forEach((u) => { while (u.firstChild) u.parentNode.insertBefore(u.firstChild, u); u.remove(); });
    clone.querySelectorAll("*").forEach((e) => {
      [...e.attributes].forEach((a) => {
        if (!["href", "src", "srcset", "alt", "title"].includes(a.name)) e.removeAttribute(a.name);
      });
    });
    return clone;
  }

  function getTitle() {
    const h1 = document.querySelector("h1");
    if (h1 && h1.textContent.trim().length > 5) return h1.textContent.trim();
    return (document.title || "").split(/[|\-–—·]/)[0].trim() || document.title || t("readerDefaultTitle");
  }

  // Transient notice in its own Shadow DOM. Replaces alert(), which froze the tab
  // until dismissed and was the only modal dialog anywhere in the extension —
  // jarring next to the rest of the UI, and it blocks the page's own scripts.
  function toast(message) {
    const old = document.getElementById(TOAST_ID);
    if (old) old.remove();
    const host = document.createElement("div");
    host.id = TOAST_ID;
    const sh = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; }
      .t { position: fixed; left: 50%; bottom: 28px; transform: translateX(-50%);
           z-index: 2147483647; max-width: 80vw; text-align: center;
           background: #1d2330; color: #e6e6e6; border: 1px solid #39414f;
           border-radius: 10px; padding: 12px 18px;
           font: 14px/1.4 system-ui, 'Segoe UI', Arial, sans-serif;
           box-shadow: 0 8px 30px rgba(0,0,0,.45);
           opacity: 0; transition: opacity .18s ease; }
      .t.in { opacity: 1; }`;
    const box = document.createElement("div");
    box.className = "t";
    box.textContent = message;      // textContent, never innerHTML
    sh.append(style, box);
    document.documentElement.appendChild(host);
    requestAnimationFrame(() => box.classList.add("in"));
    setTimeout(() => {
      box.classList.remove("in");
      setTimeout(() => { if (host.isConnected) host.remove(); }, 220);
    }, 2600);
  }

  // ---------- Rendering ----------
  let prefs = { ...DEFAULT_PREFS };

  function styleCSS(t) {
    const fontStack = prefs.font === "serif"
      ? "Georgia, 'Times New Roman', serif"
      : "system-ui, 'Segoe UI', Arial, sans-serif";
    return `
      :host { all: initial; }
      .wrap { position: fixed; inset: 0; z-index: 2147483647; overflow-y: auto;
              background: ${t.bg}; color: ${t.fg}; }
      .bar { position: sticky; top: 0; display: flex; gap: 6px; align-items: center; flex-wrap: wrap;
             padding: 10px 16px; background: ${t.bar}; border-bottom: 1px solid rgba(0,0,0,.08); }
      .bar button, .bar select { font: 13px system-ui, 'Segoe UI', sans-serif; cursor: pointer;
             background: ${t.bg}; color: ${t.fg}; border: 1px solid rgba(0,0,0,.15);
             border-radius: 6px; padding: 5px 9px; }
      .bar .spacer { flex: 1; }
      .bar .close { font-weight: 700; }
      .reader { max-width: ${prefs.width}px; margin: 0 auto; padding: 40px 24px 120px;
                font-family: ${fontStack}; font-size: ${prefs.fontSize}px; line-height: ${prefs.lineHeight}; }
      .reader h1.title { font-size: 1.7em; line-height: 1.25; margin: 0 0 .2em; }
      .reader .byline { color: ${t.muted}; font-size: .8em; margin-bottom: 1.5em; }
      .reader p { margin: 0 0 1em; }
      .reader h1,.reader h2,.reader h3 { line-height: 1.3; margin: 1.4em 0 .5em; }
      .reader a { color: inherit; text-decoration: underline; }
      .reader img, .reader picture { max-width: 100%; height: auto; display: block; margin: 1em auto; }
      .reader blockquote { border-left: 3px solid ${t.muted}; margin: 1em 0; padding: .2em 0 .2em 1em; color: ${t.muted}; }
      .reader pre { overflow:auto; background: rgba(127,127,127,.12); padding: 12px; border-radius: 8px; font-size: .85em; }
      .reader code { background: rgba(127,127,127,.12); padding: .1em .3em; border-radius: 4px; font-size: .9em; }
      .reader table { border-collapse: collapse; width: 100%; margin: 1em 0; }
      .reader td, .reader th { border: 1px solid rgba(127,127,127,.3); padding: 6px 8px; }
    `;
  }

  function buildBar() {
    return `
      <div class="bar">
        <button data-act="font-dec" title="${t("readerSmaller")}">A−</button>
        <button data-act="font-inc" title="${t("readerLarger")}">A+</button>
        <button data-act="lh" title="${t("readerLineSpacing")}">↕</button>
        <button data-act="width" title="${t("readerColumnWidth")}">↔</button>
        <button data-act="serif" title="${t("readerToggleFont")}">Aa</button>
        <select data-act="theme" title="${t("readerTheme")}">
          <option value="paper">${t("readerPaper")}</option>
          <option value="sepia">${t("readerSepia")}</option>
          <option value="night">${t("readerNight")}</option>
        </select>
        <span class="spacer"></span>
        <button class="close" data-act="close" title="${t("readerClose")}">${t("readerCloseBtn")}</button>
      </div>`;
  }

  function open() {
    if (document.getElementById(HOST_ID)) return;
    const container = pickContainer();
    if (!container) { toast(t("readerNoArticle")); return; }
    const article = sanitize(container);

    // Disable the page dark filter while reading (reader has its own theme)
    document.documentElement.setAttribute("data-noctread-reading", "1");
    if (window.__noctreadRefresh) window.__noctreadRefresh();

    const host = document.createElement("div");
    host.id = HOST_ID;
    const shadow = host.attachShadow({ mode: "open" });
    const theme = THEMES[prefs.theme] || THEMES.sepia;

    const styleEl = document.createElement("style");
    styleEl.textContent = styleCSS(theme);

    const wrap = document.createElement("div");
    wrap.className = "wrap";
    wrap.innerHTML = buildBar() +
      `<div class="reader"><h1 class="title"></h1><div class="byline"></div><div class="body"></div></div>`;
    wrap.querySelector(".title").textContent = getTitle();
    wrap.querySelector(".byline").textContent = location.hostname;
    wrap.querySelector(".body").appendChild(article);
    wrap.querySelector("select[data-act='theme']").value = prefs.theme;

    shadow.append(styleEl, wrap);
    document.documentElement.appendChild(host);
    document.documentElement.style.overflow = "hidden"; // lock page scroll

    // chrome.storage.sync allows only ~120 writes per minute. Every toolbar click
    // used to write immediately, so tapping A+ or ↕ a dozen times in a row burned
    // through the quota — and because the call passed no callback, the resulting
    // error was swallowed and the user's settings silently stopped saving.
    // Coalesce the writes into one, and actually look at lastError.
    let saveTimer = null;
    function writePrefs() {
      try {
        chrome.storage.sync.set({ [PREF_KEY]: prefs }, () => {
          const err = chrome.runtime.lastError;
          if (err && window.__noctreadDebug) console.warn("[NoctRead] reader prefs not saved:", err.message);
        });
      } catch (e) {}
    }
    function savePrefs() {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { saveTimer = null; writePrefs(); }, 500);
    }

    function rerender() {
      styleEl.textContent = styleCSS(THEMES[prefs.theme] || THEMES.sepia);
      savePrefs();
    }

    wrap.addEventListener("click", (e) => {
      const act = e.target && e.target.getAttribute && e.target.getAttribute("data-act");
      if (!act) return;
      if (act === "font-inc") prefs.fontSize = Math.min(30, prefs.fontSize + 1);
      else if (act === "font-dec") prefs.fontSize = Math.max(14, prefs.fontSize - 1);
      else if (act === "lh") prefs.lineHeight = prefs.lineHeight >= 2 ? 1.4 : Math.round((prefs.lineHeight + 0.2) * 10) / 10;
      else if (act === "width") prefs.width = prefs.width >= 900 ? 600 : prefs.width + 100;
      else if (act === "serif") prefs.font = prefs.font === "serif" ? "sans" : "serif";
      else if (act === "close") return close();
      else return;
      rerender();
    });
    wrap.querySelector("select[data-act='theme']").addEventListener("change", (e) => {
      prefs.theme = e.target.value; rerender();
    });

    document.addEventListener("keydown", onKey, true);
    function onKey(e) { if (e.key === "Escape") close(); }

    function close() {
      // Flush any debounced write, or the last tweak before closing is lost.
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; writePrefs(); }
      document.removeEventListener("keydown", onKey, true);
      host.remove();
      document.documentElement.style.overflow = "";
      document.documentElement.removeAttribute("data-noctread-reading");
      if (window.__noctreadRefresh) window.__noctreadRefresh(); // restore dark filter
    }
    window.__noctreadReaderClose = close;
  }

  function toggle() {
    if (document.getElementById(HOST_ID)) { if (window.__noctreadReaderClose) window.__noctreadReaderClose(); }
    else open();
  }

  // load prefs then wire messaging
  chrome.storage.sync.get(PREF_KEY, (data) => {
    prefs = Object.assign({}, DEFAULT_PREFS, (data && data[PREF_KEY]) || {});
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "noctread-toggle-reader") toggle();
  });
})();
