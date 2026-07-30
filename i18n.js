// NoctRead i18n — localizes extension pages (popup, options) from _locales.
// Any element with data-i18n gets its textContent set from chrome.i18n; also
// supports data-i18n-title and data-i18n-placeholder. Runs once on load.
(function () {
  const g = (k) => (k ? chrome.i18n.getMessage(k) : "") || "";
  function apply() {
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const m = g(el.getAttribute("data-i18n"));
      if (m) el.textContent = m;
    });
    document.querySelectorAll("[data-i18n-title]").forEach((el) => {
      const m = g(el.getAttribute("data-i18n-title"));
      if (m) el.title = m;
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      const m = g(el.getAttribute("data-i18n-placeholder"));
      if (m) el.placeholder = m;
    });
    try {
      const lang = chrome.i18n.getUILanguage && chrome.i18n.getUILanguage();
      if (lang) document.documentElement.lang = lang.split("-")[0];
    } catch (e) {}
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", apply);
  else apply();
})();
