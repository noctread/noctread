# NoctRead — working rules (extension)

Manifest V3 Chromium/Edge extension: universal dark mode + Reading Mode. Vanilla
JS, **no build step**. `README.md` explains the product; this file is the
operational rules.

> This repository holds the **extension only**. The Cloudflare Worker that backs
> licensing, the landing page and `/privacy` lives in a **separate private
> repository**, along with the shipped store packages and the operational notes
> for that side. Nothing here depends on it at build time — there is no build.

## Layout

| Path | What |
|---|---|
| `manifest.json` | **Source of truth for the version number** |
| `content/inject.js` | Free engine — CSS filter (invert + hue-rotate) |
| `content/dynamic/` | Paid engine — recolors per element from the page's own stylesheets |
| `content/reader.js` | Reading Mode (free, no licence checks) |
| `store/` | Listing copy, screenshots and logos |

Only 8 entries ship in the zip: `_locales`, `content`, `icons`, `options`,
`popup`, `background.js`, `i18n.js`, `manifest.json`.

## Rules that are easy to break

**A literal `$` in `_locales/*/messages.json` must be written `$$`.** Chrome's i18n
parser reads `$` as placeholder syntax, so `$4.99` renders as `.99`. This shipped
to users once. `node --check`, JSON validation and key-parity checks all pass on
it — the only way to catch it is to open the Options page and look.

**Chrome silently ignores a bare `pt` locale.** It accepts `pt_BR` and `pt_PT`
only. The symptom is the store listing quietly reporting one language fewer, with
no error anywhere.

**Never remove the one-minute `setInterval` in `inject.js` or `engine.js`.** It
looks like redundant polling next to the `storage.onChanged` listener, but it is
the only thing that makes the night schedule flip at its boundary: nothing writes
to storage at 18:00, so no event fires. Both are guarded on `schedule.enabled`.

**`options.js` `BUY_URL` must match the landing page's buy link.** They diverged
once and shipped a `test_` Stripe link to real users. The other half of that pair
lives in the private backend repo.

**Shipped packages are verified byte-for-byte against this working tree.**
`.gitattributes` pins `* -text` and `core.autocrlf` is false so Git never
rewrites line endings — without that the tree stops matching the published zip.
The zips themselves are archived in the private repo. Never reuse a version
number for different contents.

**Verify extension UI by opening the Options/popup page.** `chrome-extension://`
pages cannot be inspected by browser tooling, so UI changes need a human
screenshot, not just passing file validation.

## Entitlement

`pro === true` **OR** `Date.now() - trialStart < 15 days`, computed by a
`dynamicOn(cfg)` helper duplicated in `inject.js` and `engine.js`. New users get
15 days of the dynamic engine, then fall back to the filter engine. `trialStart`
is stamped once by the service worker on install and lives in
`chrome.storage.sync`.
