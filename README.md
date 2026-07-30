# NoctRead — Night Reader & Dark Mode (Edge / Chromium extension)

Lightweight, private dark-mode + warm night-reading themes for any website.
Manifest V3, vanilla JS, **no build step required**.

> Naming, settled: the extension is **NoctRead**. "Pro" is the name of the **paid
> tier only** — never part of the product or publisher name.

## Load it in Microsoft Edge (test in ~1 minute)
1. Open `edge://extensions`
2. Turn on **Developer mode** (left toggle).
3. Click **Load unpacked** and select this repository's root folder (the one with `manifest.json`).
4. Pin the moon icon. Open any site and toggle it. Try the sliders.
   - Global toggle: `Alt+Shift+D` · Toggle current site: `Alt+Shift+S`
   - Right-click the icon for context-menu toggles.
   - "More settings" → schedule, per-site overrides, import/export.

(Chrome works the same via `chrome://extensions`.)

## How it works
Two engines ship side by side. Exactly one owns the page at a time, decided by
`dynamicOn(cfg)` — see "Monetization" below.

- **Filter engine** (free) — `content/inject.js`. At `document_start` it injects a
  CSS filter on `<html>` (`invert(1) hue-rotate(180deg)` + brightness/contrast/
  warmth/grayscale), then **re-inverts** images/video/canvas/svg so media looks
  normal. Fast, but see the limitations below.
- **Dynamic engine** (paid, **shipped**) — `content/dynamic/*`. Reads the page's own
  stylesheets and assigns explicit dark colors per element instead of inverting, so
  native controls, popups and backgrounds stay consistent. It also runs a DOM pass
  (`dom.js`) that writes inline `!important` styles to fix colors set by JS.
- All state in `chrome.storage.sync` (syncs across the user's signed-in browsers).
  Content scripts react live via `storage.onChanged`.

> Consequence worth knowing: because the dynamic engine rewrites live DOM, any
> **light-coloured** surface on a page gets recoloured — including our own marketing
> site. `noctread.com` therefore uses raster images, not live DOM, for its
> before/after comparison. Both engines deliberately leave raster media alone.

## Known limitations of the filter approach (document for users)
- CSS background-images aren't perfectly handled (re-inverted heuristically).
- A filter on `<html>` can affect `position: fixed` layering on a few sites.
- **Native OS controls** (open `<select>` dropdowns, date pickers) can't be themed
  by a page CSS filter: the closed control is in-DOM (inverted) while the open
  popup is an OS overlay (not inverted) — one color can't satisfy both. `color-scheme: dark`
  helps scrollbars and some popups, but sites that force their own light styling
  (e.g. LinkedIn's month picker) still show a light popup.
- Per-site disable solves edge cases.
- **The Pro dynamic-theme engine removes ALL of the above** — it assigns explicit
  dark colors instead of inverting, so native controls, popups and backgrounds stay
  consistent. That's the paid differentiator (see roadmap).

## Rebranding
Change the name/strings in:
- **All six** locale files (`extName`, `extDesc`): `_locales/{en,es,fr,de,pt_BR,pt_PT}/messages.json`
  - Note: a literal `$` must be written `$$` in these files — Chrome's i18n parser
    treats `$` as placeholder syntax, so `$4.99` renders as `.99`.
  - Chrome silently ignores a bare `pt` locale; it only accepts `pt_BR` / `pt_PT`.
- `manifest.json` → `short_name`, `action.default_title`
- UI text in `popup/popup.html` and `options/options.html`
- Icons in `icons/` (regenerate with `tools/make-icons.ps1` if you keep one)

## Roadmap
- v0.1: filter dark mode, global/per-site toggle, brightness/contrast/warmth/grayscale, schedule, shortcuts, i18n en/es, import/export.
- v0.2: **Reading Mode** — heuristic article extraction rendered in an isolated Shadow DOM, with typography controls (size, line height, column width, serif/sans) and Paper/Sepia/Night themes. Shortcut `Alt+Shift+R`, popup button, supersedes the page filter while open. Free, not gated — `reader.js` has no license checks.
- v1.1: more locales (pt/fr/de), allow/deny lists UX, smarter background-image handling, save-to-read-later.
- v1.4 **(shipped, current)**: the dynamic per-element theme engine is live and is
  the paid tier, gated by a license key validated against a small serverless
  endpoint. Six locales. See `manifest.json` for the authoritative version number.

## Monetization model — 15-day dynamic-theme trial
- The **dynamic engine** is the paid experience and the default on install. Every
  new user gets a **15-day free trial** of it, then it falls back to the free
  **filter** engine unless they hold a license.
- Entitlement is computed the same way everywhere: `pro === true` **OR**
  `Date.now() - trialStart < 15 days`. `trialStart` is stamped once by the service
  worker on install (`background.js`), lives in `chrome.storage.sync`, and the two
  engines (`content/inject.js`, `content/dynamic/engine.js`) each gate on it via a
  small `dynamicOn(cfg)` helper. `options.js`/`popup.js` show the countdown.
- A "Pro" unlock screen validates a **license key** against a tiny serverless
  endpoint (a Cloudflare Worker plus Stripe, kept in a separate private
  repository). On success it sets `pro: true`, which keeps the dynamic engine on
  for good.
- Trial state is client-side (sync storage), so it's generous by design and not
  tamper-proof; the **license check** is the real gate for lasting Pro.
- Never collect personal data; validate keys only. State the privacy stance in
  the store listing — it speeds approval and builds trust.

## Store submission checklist
Both stores are live/submitted — this section is now a record, not a to-do.
Copy for listings lives in `store/listing.md`, which is the source of truth.

- [x] Partner Center developer account (Edge) and Chrome Web Store account.
- [x] Privacy policy hosted at <https://noctread.com/privacy> (served by the Worker).
- [x] Permission justifications written — see the table in `store/listing.md`.
- [x] 6 screenshots + localized listings in all six locales.
- [ ] Consider reducing `<all_urls>` to opt-in/on-click later for trust.

Gotcha worth remembering: Partner Center **detects** a locale from the package but
does not create its listing. Each language must be added by hand under
*Store listings → Add a language*, then given a description (250 char minimum) and
a logo. Chrome disables "Upload new package" while a review is pending.

## Privacy
NoctRead collects no personal or browsing data. Preferences stay on the device /
the browser's own sync and never reach a server.

It makes network requests in exactly two situations, both narrow:

1. **Licence activation.** On **Activate**, `options.js` POSTs the license key the
   user typed to `LICENSE_API/validate`. Nothing else goes with it — no page
   content, no URLs, no identifiers.
2. **Cross-origin stylesheets, dynamic engine only.** To recolour a page the
   dynamic engine reads its stylesheets; CSSOM refuses to expose cross-origin
   ones, so `background.js` re-requests that same URL — the page had already
   loaded it. Cookies are omitted, only public `http(s)` origins are accepted
   (loopback and private ranges are refused), the body is capped and the request
   times out. The response is used solely to compute colours locally.

There is no analytics or telemetry of any kind.

> Do not describe the extension as making "no network requests", nor as making
> "exactly one" — the first was true before Pro licensing landed, the second
> before the dynamic engine shipped. Both are now false. `store/privacy.html` and
> the `/privacy` page served by the Worker must say the same thing; keep all three
> in sync.
