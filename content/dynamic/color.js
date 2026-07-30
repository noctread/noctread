// NoctRead dynamic engine — color math (Phase 1).
// Pure module: runs both in the content script (window.NoctReadColor) and in
// Node (module.exports) so the transfer function can be unit-tested off-browser.
//
// Core idea: a single symmetric "lightness flip" applied to every color token.
// Light -> dark, dark -> light, hue/saturation preserved, with clamps so accents
// stay readable and we never hit pure black/white glare. This lets us recolor
// whole stylesheets without knowing whether a color is a background or text.

(function (root) {
  "use strict";

  // Minimal named-color map (most sites use hex/rgb; this covers the common words).
  var NAMED = {
    transparent: "rgba(0,0,0,0)", black: "#000000", white: "#ffffff", red: "#ff0000",
    green: "#008000", blue: "#0000ff", yellow: "#ffff00", orange: "#ffa500",
    purple: "#800080", gray: "#808080", grey: "#808080", silver: "#c0c0c0",
    navy: "#000080", teal: "#008080", maroon: "#800000", olive: "#808000",
    lime: "#00ff00", aqua: "#00ffff", cyan: "#00ffff", magenta: "#ff00ff",
    fuchsia: "#ff00ff", pink: "#ffc0cb", gold: "#ffd700", brown: "#a52a2a",
    whitesmoke: "#f5f5f5", lightgray: "#d3d3d3", lightgrey: "#d3d3d3",
    darkgray: "#a9a9a9", darkgrey: "#a9a9a9", dimgray: "#696969", dimgrey: "#696969"
  };

  function clamp(v, min, max) { return v < min ? min : (v > max ? max : v); }

  function num(x) { x = x.trim(); return x.charAt(x.length - 1) === "%" ? Math.round(parseFloat(x) * 2.55) : parseInt(x, 10); }
  function pct(x) { return parseFloat(x) / 100; }
  function alpha(x) { x = x.trim(); return x.charAt(x.length - 1) === "%" ? parseFloat(x) / 100 : parseFloat(x); }

  // OKLCH / OKLab components (CSS Color 4). L is 0..1 (or %). Chroma and the a/b
  // axes take a number or a percentage where 100% == 0.4. `none` resolves to 0.
  function okL(x) { x = x.trim(); if (x === "none") return 0; return x.charAt(x.length - 1) === "%" ? parseFloat(x) / 100 : parseFloat(x); }
  function okC(x) { x = x.trim(); if (x === "none") return 0; return x.charAt(x.length - 1) === "%" ? parseFloat(x) / 100 * 0.4 : parseFloat(x); }
  // Convert OKLab -> sRGB (Björn Ottosson's matrices), then gamma-encode to 0..255.
  function oklabToRgb(L, a, b, al) {
    var l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    var m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    var s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    var l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
    var lr = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    var lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    var lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
    var enc = function (v) {
      v = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; // linear -> sRGB (negatives fall to the linear branch -> clamped)
      return clamp(Math.round(v * 255), 0, 255);
    };
    return { r: enc(lr), g: enc(lg), b: enc(lb), a: clamp(al, 0, 1) };
  }

  function parseColor(input) {
    if (!input && input !== 0) return null;
    var s = String(input).trim().toLowerCase();
    if (!s) return null;
    if (NAMED[s]) s = NAMED[s];
    if (s === "rgba(0,0,0,0)") return { r: 0, g: 0, b: 0, a: 0 };

    if (s.charAt(0) === "#") {
      var hex = s.slice(1);
      if (hex.length === 3 || hex.length === 4) hex = hex.split("").map(function (c) { return c + c; }).join("");
      if (hex.length !== 6 && hex.length !== 8) return null;
      var r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
      var a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if (isNaN(r) || isNaN(g) || isNaN(b)) return null;
      return { r: r, g: g, b: b, a: a };
    }

    var m = s.match(/^rgba?\(([^)]+)\)$/);
    if (m) {
      var p = m[1].split(/[,/\s]+/).filter(Boolean);
      var rr = num(p[0]), gg = num(p[1]), bb = num(p[2]);
      var aa = p[3] !== undefined ? alpha(p[3]) : 1;
      if (isNaN(rr) || isNaN(gg) || isNaN(bb)) return null;
      return { r: clamp(rr, 0, 255), g: clamp(gg, 0, 255), b: clamp(bb, 0, 255), a: clamp(aa, 0, 1) };
    }

    m = s.match(/^hsla?\(([^)]+)\)$/);
    if (m) {
      var q = m[1].split(/[,/\s]+/).filter(Boolean);
      var h = parseFloat(q[0]), sat = pct(q[1]), li = pct(q[2]);
      var ha = q[3] !== undefined ? alpha(q[3]) : 1;
      if (isNaN(h) || isNaN(sat) || isNaN(li)) return null;
      var rgb = hslToRgb(h, sat, li); rgb.a = clamp(ha, 0, 1); return rgb;
    }

    m = s.match(/^oklch\(([^)]+)\)$/);
    if (m) {
      var oc = m[1].split(/[,/\s]+/).filter(Boolean);
      var oL = okL(oc[0]), oC = okC(oc[1]), oH = oc[2] === "none" ? 0 : parseFloat(oc[2]);
      var oa = oc[3] !== undefined ? alpha(oc[3]) : 1;
      if (isNaN(oL) || isNaN(oC) || isNaN(oH)) return null;
      var hr = oH * Math.PI / 180;
      return oklabToRgb(oL, oC * Math.cos(hr), oC * Math.sin(hr), oa);
    }

    m = s.match(/^oklab\(([^)]+)\)$/);
    if (m) {
      var ob = m[1].split(/[,/\s]+/).filter(Boolean);
      var bL = okL(ob[0]), ba = okC(ob[1]), bb = okC(ob[2]);
      var ba2 = ob[3] !== undefined ? alpha(ob[3]) : 1;
      if (isNaN(bL) || isNaN(ba) || isNaN(bb)) return null;
      return oklabToRgb(bL, ba, bb, ba2);
    }
    return null;
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), h = 0, s = 0, l = (max + min) / 2;
    if (max !== min) {
      var d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return { h: h * 360, s: s, l: l };
  }

  function hslToRgb(h, s, l) {
    h = (((h % 360) + 360) % 360) / 360;
    var r, g, b;
    if (s === 0) { r = g = b = l; }
    else {
      var hue2rgb = function (p, q, t) {
        if (t < 0) t += 1; if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
      };
      var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
      r = hue2rgb(p, q, h + 1 / 3); g = hue2rgb(p, q, h); b = hue2rgb(p, q, h - 1 / 3);
    }
    return { r: Math.round(r * 255), g: Math.round(g * 255), b: Math.round(b * 255) };
  }

  function withHSL(h, s, l, a) {
    var rgb = hslToRgb(h, s, l);
    return { r: rgb.r, g: rgb.g, b: rgb.b, a: a };
  }

  // Context-aware transfer. `context`: 'bg' | 'fg' | 'border' | 'unknown'.
  // The CSS rewriter knows the property (background-color vs color vs border-*),
  // so it passes the right context — that's how we satisfy:
  //   #1 base bg ~ #1a1a1a   #2 already-dark stays dark (per context)   #3 dim bright accents
  function modify(c, context) {
    if (!c) return null;
    if (c.a === 0) return c; // fully transparent: leave it
    context = context || "unknown";
    var hsl = rgbToHsl(c.r, c.g, c.b);
    var L = hsl.l, S = hsl.s, H = hsl.h;
    var gray = S < 0.15;
    var l2;

    if (context === "bg") {
      // Backgrounds end up dark and nearly neutral (kill warm/brown tints from
      // cream originals). Already-dark backgrounds stay dark.
      l2 = L > 0.5 ? clamp(0.07 + (1 - L) * 0.04, 0.06, 0.12)  // light -> deep neutral dark
                   : clamp(L * 0.7, 0.05, 0.16);               // dark -> keep dark
      return withHSL(H, gray ? S : Math.min(S, 0.08), l2, c.a);
    }
    if (context === "fg" || context === "text") {
      // Text ends up light & readable regardless of original.
      l2 = L < 0.55 ? clamp(1 - L, 0.72, 0.92)   // dark text -> light
                    : clamp(L, 0.72, 0.92);       // light text -> keep light (cap glare)
      return withHSL(H, gray ? S : Math.min(S, 0.70), l2, c.a);
    }
    if (context === "border") {
      l2 = clamp(1 - L, 0.18, 0.38); // subtle dark-mode separators
      return withHSL(H, gray ? S : Math.min(S, 0.40), l2, c.a);
    }
    // unknown (e.g. shorthand we can't classify): symmetric flip + dim bright accents (#3)
    if (gray) l2 = clamp(1 - L, 0.10, 0.90);
    else l2 = clamp(1 - L, 0.25, 0.72); // upper cap 0.72 tames neon accents
    return withHSL(H, gray ? S : Math.min(S, 0.85), l2, c.a);
  }

  function toCss(c) {
    if (!c) return null;
    var hx = function (x) { return ("0" + Math.round(x).toString(16)).slice(-2); };
    if (c.a >= 1) return "#" + hx(c.r) + hx(c.g) + hx(c.b);
    return "rgba(" + Math.round(c.r) + "," + Math.round(c.g) + "," + Math.round(c.b) + "," + (Math.round(c.a * 1000) / 1000) + ")";
  }

  var cache = Object.create(null);
  function modifyCss(input, context) {
    context = context || "unknown";
    var key = context + "|" + input;
    if (key in cache) return cache[key];
    var c = parseColor(input);
    var out = c ? toCss(modify(c, context)) : null;
    cache[key] = out;
    return out;
  }

  var api = {
    parseColor: parseColor, modify: modify, modifyCss: modifyCss, toCss: toCss,
    rgbToHsl: rgbToHsl, hslToRgb: hslToRgb
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.NoctReadColor = api;
})(typeof self !== "undefined" ? self : this);
