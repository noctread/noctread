// NoctRead dynamic engine — stylesheet rewriting (Phase 2).
// Reads the page's stylesheets and emits an "override" stylesheet that recolors
// each declaration by CONTEXT (background/text/border), using color.js.
// Cross-origin sheets (CSSOM blocked) are fetched by the service worker and
// re-parsed via a constructable stylesheet so we reuse the same CSSOM walker.

(function (root) {
  "use strict";
  var Color = root.NoctReadColor;

  // Match hex / rgb(a) / hsl(a). CSSOM normalizes named colors to rgb(), so we
  // don't need a named-color table here.
  var COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/g;

  // Our own style elements (engine.js BASE_ID / OUT_ID). Never walk these — see rebuild().
  var OURS = { "noctread-dyn-base": 1, "noctread-dynamic": 1 };

  // CSS custom properties (--foo) hold colors that var() later resolves in an
  // unknown context (a light --brand used as a :hover background stays light
  // because we can't see the usage). Recolor the DEFINITION, inferring context
  // from the variable name; fall back to a symmetric flip ("unknown").
  function ctxForCustomProp(name) {
    if (/(?:^|[-_])(?:bg|background|surface|backdrop|paper|canvas|fill|panel|card|elevation)(?:$|[-_\d])/.test(name)) return "bg";
    if (/(?:^|[-_])(?:text|fg|foreground|ink|font|label|heading|title|body|content|copy)(?:$|[-_\d])/.test(name)) return "fg";
    if (/(?:^|[-_])(?:border|outline|divider|separator|stroke|rule|line|ring|shadow)(?:$|[-_\d])/.test(name)) return "border";
    return "unknown";
  }

  function ctxFor(prop) {
    if (prop.lastIndexOf("--", 0) === 0) return ctxForCustomProp(prop);
    if (prop === "color" || prop === "caret-color" || prop === "fill" ||
        prop === "stroke" || prop === "text-decoration-color") return "fg";
    if (prop === "background" || prop === "background-color" || prop === "background-image") return "bg";
    if (prop.lastIndexOf("border", 0) === 0 || prop === "outline" || prop === "outline-color" ||
        prop === "column-rule" || prop === "column-rule-color") return "border";
    if (prop === "box-shadow" || prop === "text-shadow") return "unknown";
    return null;
  }

  function modifyValue(value, ctx) {
    if (!value) return value;
    if (value.indexOf("(") < 0 && value.indexOf("#") < 0) return value; // no color token
    return value.replace(COLOR_RE, function (tok) {
      var m = Color.modifyCss(tok, ctx);
      return m || tok;
    });
  }

  function walk(rules, out) {
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      try {
        if (r.style && r.selectorText) {                 // CSSStyleRule
          var decls = "";
          var st = r.style;
          for (var j = 0; j < st.length; j++) {
            var prop = st.item(j);
            var ctx = ctxFor(prop);
            if (!ctx) continue;
            var val = st.getPropertyValue(prop);
            var nv = modifyValue(val, ctx);
            if (nv && nv !== val) decls += prop + ":" + nv + " !important;";
          }
          if (decls) out.push(r.selectorText + "{" + decls + "}");
        } else if (r.cssRules && ("media" in r)) {        // @media
          var inM = []; walk(r.cssRules, inM);
          if (inM.length) out.push("@media " + r.media.mediaText + "{" + inM.join("") + "}");
        } else if (r.cssRules && ("conditionText" in r)) { // @supports
          var inS = []; walk(r.cssRules, inS);
          if (inS.length) out.push("@supports " + r.conditionText + "{" + inS.join("") + "}");
        }
      } catch (e) { /* skip a bad rule, never blank the page */ }
    }
  }

  function fetchCss(url) {
    return new Promise(function (resolve) {
      try {
        chrome.runtime.sendMessage({ type: "noctread-fetch-css", url: url }, function (resp) {
          resolve(resp && resp.ok ? resp.text : null);
        });
      } catch (e) { resolve(null); }
    });
  }

  // Build the override CSS for the whole document. Async because cross-origin
  // sheets are fetched. Returns a string.
  function rebuild() {
    var out = [];
    var sheets = document.styleSheets;
    var pending = [];
    for (var i = 0; i < sheets.length; i++) {
      var sh = sheets[i];
      if (sh.disabled) continue;
      // Skip BOTH of our own sheets. Missing the base sheet here meant its floor
      // colors were re-fed through the recolorer on every rebuild, so the page
      // ended up at the modified tone (#141414 -> #0e0e0e, placeholder
      // #8a8a8a -> #b8b8b8) instead of the one baseCSS() actually specifies.
      if (sh.ownerNode && OURS[sh.ownerNode.id]) continue;
      var rules = null;
      try { rules = sh.cssRules; } catch (e) { rules = null; }
      if (rules) walk(rules, out);
      else if (sh.href) pending.push(sh.href);
    }
    if (!pending.length) return Promise.resolve(out.join("\n"));
    return Promise.all(pending.map(function (href) {
      return fetchCss(href).then(function (text) {
        if (!text) return;
        try {
          if (typeof CSSStyleSheet !== "undefined" && CSSStyleSheet.prototype.replaceSync) {
            var cs = new CSSStyleSheet();
            cs.replaceSync(text);
            walk(cs.cssRules, out);
          }
        } catch (e) {}
      });
    })).then(function () { return out.join("\n"); });
  }

  root.NoctReadCss = { rebuild: rebuild, modifyValue: modifyValue, ctxFor: ctxFor };
})(typeof self !== "undefined" ? self : this);
