// NoctRead dynamic engine — DOM pass (Phase 4).
// Safety net that catches colors the stylesheet rewrite can't: inline styles and
// colors applied by JS. Walks text-bearing elements; if a text color ends up
// low-contrast against its (now dark) background, it lightens it. Also recolors
// inline background colors. A debounced MutationObserver keeps it applied on SPAs.

(function (root) {
  "use strict";
  var Color = root.NoctReadColor;

  function lum(c) { return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255; }

  // `elCs` is el's already-resolved computed style, reused for the first hop so we
  // don't resolve the same element twice (callers always have it to hand).
  function bgOf(el, elCs) {
    var n = el, cs = elCs;
    while (n && n.nodeType === 1) {
      try {
        if (!cs) cs = getComputedStyle(n);
        var c = Color.parseColor(cs.backgroundColor);
        if (c && c.a >= 0.5) return c;
      } catch (e) {}
      n = n.parentElement;
      cs = null;
    }
    return { r: 20, g: 20, b: 20, a: 1 }; // our base #141414
  }

  function hasDirectText(el) {
    for (var i = 0; i < el.childNodes.length; i++) {
      var n = el.childNodes[i];
      if (n.nodeType === 3 && n.nodeValue && n.nodeValue.trim()) return true;
    }
    return false;
  }

  // Sites commonly put `mix-blend-mode: multiply` (or darken) on a product photo
  // so a white-background image blends seamlessly onto a white page — multiply
  // against white is a no-op. Once we darken the page to near-black, multiply
  // crushes every channel toward 0, rendering the whole image solid black (seen
  // on Amazon thumbnails). Neutralize it: on our dark background the blend trick
  // has no purpose anyway, and `normal` just shows the image as-is.
  function fixBlend(el, cs) {
    var bm = cs.mixBlendMode;
    if (bm === "multiply" || bm === "darken") {
      el.style.setProperty("mix-blend-mode", "normal", "important");
    }
  }

  // Darken any element whose COMPUTED background is opaque and light, regardless
  // of where the color came from (inline, class, CSS var, or a cross-origin sheet
  // the override couldn't reach). This is what keeps page wrappers from staying white.
  function fixBg(el, cs) {
    var bc = Color.parseColor(cs.backgroundColor);
    if (bc && bc.a >= 0.5 && lum(bc) > 0.55) {
      el.style.setProperty("background-color", Color.toCss(Color.modify(bc, "bg")), "important");
    }
  }

  function fixText(el, cs) {
    var col = Color.parseColor(cs.color);
    if (!col || col.a < 0.2) return;
    var bg = bgOf(el, cs);
    if (Math.abs(lum(col) - lum(bg)) < 0.30) {           // low contrast
      el.style.setProperty("color", Color.toCss(Color.modify(col, "fg")), "important");
    }
  }

  // SVG icons (checkmarks, arrows): recolor only when the shape's fill ends up
  // low-contrast on a dark background. Light icons (e.g. white circles) are kept.
  var SVG_TAGS = { svg: 1, path: 1, circle: 1, rect: 1, polygon: 1, polyline: 1, line: 1, ellipse: 1, g: 1, use: 1 };
  // Form controls render their value/label via the element's own `color`, not a
  // child text node — so hasDirectText() misses them and fixText never lightens
  // them, leaving typed text black on our dark field (invisible). Treat them as text.
  var FORM_TAGS = { input: 1, textarea: 1, select: 1, option: 1, optgroup: 1 };

  // Writable fields (where the user types text/numbers): text-like inputs, textarea,
  // select. Not toggles/sliders/buttons.
  var FIELD_INPUT = /^(text|email|password|search|tel|url|number|date|datetime-local|month|week|time|)$/;
  function isTextField(el) {
    var t = (el.tagName || "").toLowerCase();
    if (t === "textarea" || t === "select") return true;
    if (t === "input") return FIELD_INPUT.test((el.getAttribute("type") || "").toLowerCase());
    return false;
  }

  // Give the writable area a tone LIGHTER than the page (#141414) plus a visible
  // border, so the user can see where to type. fixText then lightens the value.
  // Idempotent: sets the same fixed values every time, so re-runs are no-ops.
  function fixField(el) {
    el.style.setProperty("background-color", "#232323", "important");
    el.style.setProperty("border", "1px solid #565656", "important");
  }
  function fixSvg(el, cs) {
    var bg = bgOf(el, cs);
    var fill = Color.parseColor(cs.fill);
    if (fill && fill.a > 0.2 && Math.abs(lum(fill) - lum(bg)) < 0.30) {
      var nf = Color.toCss(Color.modify(fill, "fg"));
      el.style.setProperty("fill", nf, "important");
      el.style.setProperty("color", nf, "important"); // for fill:currentColor icons
    }
    var stroke = Color.parseColor(cs.stroke);
    if (stroke && stroke.a > 0.2 && Math.abs(lum(stroke) - lum(bg)) < 0.30) {
      el.style.setProperty("stroke", Color.toCss(Color.modify(stroke, "fg")), "important");
    }
  }

  // Icon-font glyphs rendered via ::before/::after content (e.g. header checkmarks)
  // aren't text nodes or SVG, so they slip past fixText/fixSvg. They inherit color
  // via currentColor, so lighting the element's color fixes the glyph.
  function fixPseudoIcon(el, cs) {
    var bg = null;
    for (var k = 0; k < 2; k++) {
      var pseudo = k === 0 ? "::before" : "::after";
      var pcs;
      try { pcs = getComputedStyle(el, pseudo); } catch (e) { continue; }
      var content = pcs.content;
      if (!content || content === "none" || content === "normal" || content === '""' || content === "''") continue;
      var col = Color.parseColor(pcs.color);
      if (!col || col.a < 0.2) continue;
      if (bg === null) bg = bgOf(el, cs);
      if (Math.abs(lum(col) - lum(bg)) < 0.30) {
        el.style.setProperty("color", Color.toCss(Color.modify(col, "fg")), "important");
        return;
      }
    }
  }

  // Interactive states (:hover / :focus) can swap in colors — often via CSS
  // variables or rules the stylesheet pass can't resolve — that leave a light
  // background or low-contrast text (e.g. a button that inverts on hover). The
  // static passes never catch these because the element isn't in that state when
  // they run. Fix the element under the pointer/focus on the fly, reading its
  // resolved computed style, so the source of the color (var, gradient, JS)
  // doesn't matter. Inline !important overrides persist, so once fixed it stays.
  // Run synchronously inside the event handler (NOT on rAF/timeout) so the fix
  // lands in the same turn the :hover state is applied, before the browser paints
  // the frame — otherwise the light hover background flashes for one frame on the
  // first hover. Bounded work: the styled control is the target or a near ancestor.
  var lastInteract = null;
  function onInteract(e) {
    var el = e.target;
    if (el === lastInteract) return;                  // cheap guard against repeat events on the same node
    lastInteract = el;
    for (var depth = 0; el && el.nodeType === 1 && depth < 6; el = el.parentElement, depth++) processEl(el);
  }

  // Apply every pass to one element. Idempotent: each fixer only acts when the
  // element is actually wrong (low contrast / light bg), so re-running is a no-op
  // once fixed — which is what makes the synchronous re-apply below safe.
  function processEl(el) {
    if (!el || el.nodeType !== 1) return;
    try {
      // Resolve the computed style ONCE and hand it to every pass. Each fixer used
      // to call getComputedStyle itself, so a single element cost up to four forced
      // style resolutions — multiplied by the 9000-element bound in run(), and
      // repeated on every debounced pass after a mutation. That was the engine's
      // dominant cost on large pages.
      var cs;
      try { cs = getComputedStyle(el); } catch (e) { return; }
      var tag = (el.tagName || "").toLowerCase();
      fixBlend(el, cs);                        // neutralize multiply/darken crushed-to-black images
      if (isTextField(el)) fixField(el);       // writable field: lighter bg + visible border
      else fixBg(el, cs);                      // everything else: darken light backgrounds
      if (SVG_TAGS[tag]) fixSvg(el, cs);
      else if (hasDirectText(el) || FORM_TAGS[tag]) fixText(el, cs);
      else fixPseudoIcon(el, cs);
    } catch (e) {}
  }

  function run() {
    var els = document.body ? document.body.querySelectorAll("*") : [];
    var n = Math.min(els.length, 9000);                  // bound the cost
    for (var i = 0; i < n; i++) processEl(els[i]);
  }

  // On SPAs (React/Vue) the framework re-renders nodes and wipes our inline fix,
  // then re-inserts them dark — the debounced full pass only re-applies 300ms
  // later, so the element visibly FLICKERS dark<->light (seen on the Cloudflare
  // dashboard: nav icons blinking). Fix the mutated nodes SYNCHRONOUSLY inside the
  // observer callback (a microtask that runs before the next paint) so the dark
  // frame never reaches the screen. Bounded per batch so a mutation storm can't
  // stall the page; whatever we skip the debounced run() still catches. Safe to
  // re-run because processEl is idempotent (no-op on already-correct elements).
  function onMutations(muts) {
    var budget = 600;
    for (var i = 0; i < muts.length && budget > 0; i++) {
      var mu = muts[i];
      if (mu.type === "attributes") {
        processEl(mu.target); budget--;
      } else if (mu.type === "childList") {
        for (var j = 0; j < mu.addedNodes.length && budget > 0; j++) {
          var an = mu.addedNodes[j];
          if (!an || an.nodeType !== 1) continue;
          processEl(an); budget--;
          var kids = an.querySelectorAll ? an.querySelectorAll("*") : [];
          for (var k = 0; k < kids.length && budget > 0; k++) { processEl(kids[k]); budget--; }
        }
      }
    }
    schedule();                                          // debounced full pass mops up the rest
  }

  var observer = null, timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () {
      timer = null;
      (window.requestIdleCallback || function (f) { setTimeout(f, 0); })(run);
    }, 300);
  }
  function start() {
    if (observer) return;
    run();
    document.addEventListener("mouseover", onInteract, true);
    document.addEventListener("focusin", onInteract, true);
    observer = new MutationObserver(onMutations);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] });
  }
  function stop() {
    if (observer) { observer.disconnect(); observer = null; }
    if (timer) { clearTimeout(timer); timer = null; }
    document.removeEventListener("mouseover", onInteract, true);
    document.removeEventListener("focusin", onInteract, true);
  }

  root.NoctReadDom = { run: run, start: start, stop: stop };
})(typeof self !== "undefined" ? self : this);
