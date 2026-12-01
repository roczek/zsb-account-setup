# Historical compatibility review

These notes accompanied the locally modified, unsigned **Routed Account Setup 1.11.0**.
For subsequent public changes and current test commands, see
[CHANGELOG.md](CHANGELOG.md) and [README.md](README.md).
It uses a read-only compatibility guard instead of a fixed Hub-version list.
The plugin still depends on unsupported Hub internals; a passing check is not
a guarantee of runtime compatibility. Historical changes are recorded below.

## Version 1.11.0 — local nickname entry

**Set local nickname** opens a sandboxed local form, available before signup
and while a setup window is open. Enter a nickname and choose whether to
**Append the next username number**:

- Checked: `Player` plus counter `37` fills `Player37`. A successful import
  advances the username counter as before.
- Unchecked: `Player` fills exactly `Player`; the username counter is neither
  required nor advanced. Email alias numbering/history remain independent.

The existing default is `roczek` with the counter enabled until you choose
another value. The selection lasts only for the current plugin session.
Stopping/restarting the plugin restores that default; entered nicknames are
not added to the plugin data cache. The normal imported account name is still
stored by Hub as part of the account.

The form previews the name using the counter at opening. Filling uses the
current counter and validates the complete nickname again. Local validation
allows letters, numbers, underscores, dots and dashes, with at most 40
characters including the optional number. The site still decides name
availability and its own signup rules.

Input validation and sender/frame checks run in the main process. Changes
during fill/import are rejected. Closing/stopping removes the form's IPC
listener. Changing the nickname mode after filling cannot change the counter
snapshot committed by that already-filled session. Counter/history write
failures still preserve a successfully imported account and its session.

Validation:

- Working source and installed **1.10.0** matched before editing.
- **60 Node tests passed** with the standard four-file test command, including
  custom prefixes, exact names, counter failure/snapshot behavior, invalid
  names, foreign IPC, operation locking and window cleanup.
- `test-nickname-electron.js` passed in isolated Electron **41.1.1**, testing
  both modes, live form preview, validation, save/close and IPC cleanup.
  Sandbox/context isolation were enabled, renderer Node APIs unavailable,
  and external HTTP(S)/WebSocket traffic blocked.
- All JavaScript syntax checks passed. Both compatibility guards passed
  against the installed **Hub 1.2.34** ASAR using synthetic contexts and the
  existing reviewed 1.2.33 hash profile.

No live signup, real account import or game operation was performed.

Install `zsb-account-setup-1.11.0.zip` using **Plugins → Custom plugins →
Import .zip**, restart Hub and check **Compatibility OK**. The unsigned build
requires **Allow unverified plugins**. Choose **Set local nickname**, save
your selection, then use **Fill signup fields** in the routed signup window.

## Version 1.10.0 — local email entry and alias history

Use **Set local email / history** to type a base address, for example
`person@example.com`. Fill signup fields inserts the existing email counter
immediately before `@`: `person+10@example.com`, `person+11@example.com`, etc.
There is no hardcoded Gmail address. Enter the base without a `+tag`; the
mail provider must support plus addressing for mail to reach that inbox.
The selected base address stays in memory until the plugin stops.

After a successful account import, the email is saved in the plugin's local
`ctx.data` JSON cache under `emailHistory` (schema version 1). The verified
session email takes precedence when available, otherwise the last successfully
filled address is used. Failed imports, merely filling fields and cancelled
setups do not add history entries. Registrations completed outside this
plugin or not imported into Hub are not automatically discovered.

Previously recorded aliases are skipped, even if the email counter was reset.
The counter advances from the number actually filled. History survives plugin
restarts; the local email window shows the latest 1000 recorded addresses and
offers their base addresses as suggestions. All recorded addresses are retained
in the cache. Comparisons ignore case but do not merge provider-specific dot
variants or other aliases.

The cache contains email addresses, not passwords, tokens or proxy data. It is
ordinary local Hub plugin data, not encrypted credential storage. The password
workflow remains memory-only. Cache write failures are reported after preserving
the imported account/session, and unsaved addresses remain in plugin memory.
Opening **Set local email / history** retries a pending save. Malformed history
reported by the data API is not silently reset; Hub's own `data.get` returns an
empty object on filesystem/JSON read failure, so it cannot detect every damaged
or externally deleted cache.

The local email window retains sandbox, context isolation and disabled Node
integration. Input is validated in the main process, IPC is bound to that
window, and addresses are passed as data rather than inserted into HTML.

### Compatibility and validation

The installed Hub was independently read as **1.2.34**. A fresh extraction of
all nine checked files is identical to the reviewed 1.2.33 profile; no duplicate
hash profile was added. The reviewed host's `ctx.data.get/set` methods read
plugin-scoped JSON and write via a temporary file followed by rename.
Those two required APIs were added to Account Setup's compatibility contract;
the existing hash/runtime guard remains enabled.

- `node --test test-regressions.js test-compatibility.js test-preload.js test-offline.js`:
  **53 tests passed**, including synthetic alias generation, cache reload,
  duplicate skipping, malformed input/history, import and persistence failures,
  actual routed identity extraction and password/token exclusion from cache.
- `test-email-electron.js` passed in a separate Electron **41.1.1** runtime:
  local form, synthetic history/suggestions, validation, saving, IPC cleanup,
  sandbox/context isolation and absence of renderer Node APIs. External network
  requests were blocked.
- JavaScript syntax checks passed. Both plugin guards passed against the actual
  installed 1.2.34 ASAR with synthetic contexts; enrollment v1 passed with mocked
  Hub APIs.
- No real accounts were registered or imported, and no game operations were
  performed. The installed plugin, active Hub data and ASAR were not modified.

### Install 1.10.0

Finish/cancel setup. Import `zsb-account-setup-1.10.0.zip` through **Plugins →
Custom plugins → Import .zip**, restart Hub and check **Compatibility OK**.
The unsigned build requires **Settings → Allow unverified plugins**.
Select **Set local email / history**, enter your base address, set the local
password and use **Fill signup fields** in the routed signup window.

## Version 1.9.0 — paired profiles and optional rendering experiments

### Device and region settings

The Windows device preset combines CPU/RAM with CSS screen size, viewport,
device pixel ratio, 24-bit reported color and touch support. It takes precedence
over the separate CPU, memory, screen and color-depth controls. It does not
replace the actual operating system, user agent, GPU, drivers or fonts.

| Device preset | Screen (CSS pixels) | Viewport | DPR | Touch points |
| --- | --- | --- | --- | --- |
| HD laptop | 1366×768 | 1280×680 | 1 | 0 |
| Full HD laptop, 125% | 1536×864 | 1280×720 | 1.25 | 0 |
| Full HD laptop, 150% | 1280×720 | 1120×620 | 1.5 | 0 |
| Full HD desktop | 1920×1080 | 1536×864 | 1 | 0 |
| QHD desktop | 2560×1440 | 1920×1080 | 1 | 0 |
| 4K desktop | 1920×1080 | 1600×900 | 2 | 0 |
| Windows tablet, 2560×1600 panel | 1280×800 | 1120×700 | 2 | 10 |
| Windows tablet, 2736×1824 panel | 1368×912 | 1280×800 | 2 | 10 |

The regional preset pairs `navigator.language/languages`, session
`Accept-Language`, default Intl locale and Date/Intl timezone:
Polish/Warsaw, German/Berlin, French/Paris, Spanish/Madrid, English/London
or English/New York. It overrides the individual language setting.
No IP geolocation is performed. Choose the region appropriate to the selected
route manually; Random region does not infer the proxy's country.

Color scheme (light/dark), motion (normal/reduced) and contrast (normal/more)
have independent Off/Random/fixed controls. Actual Chromium CSS media emulation
is used, so page styles and `matchMedia` agree. Custom mode also offers reported
24/30-bit color depth; selecting 30 does not provide actual HDR capability.

### Optional signal experiments

- **Canvas:** four deterministic variants alter one opaque pixel/channel
  in normal 8-bit 2D readback and HTML canvas PNG/data URL/blob exports.
  Subregion coordinates are accounted for, repeats are stable and the
  underlying visible canvas is not changed. Transparent/empty canvases and
  other readback formats may remain unchanged.
- **WebGL:** Off or Hide debug renderer extension, applied to WebGL 1 and 2.
  This hides `WEBGL_debug_renderer_info` through the wrapped APIs. It does not
  invent GPU names or change rendering, hardware capabilities or pixel output.
- **Audio:** four deterministic AudioBuffer variants apply approximately
  ±1e-7 to spaced, nonzero, finite samples. Channel reads and copies agree,
  with no cumulative change on repeat reads. This changes samples in the
  actual buffer, not an advertised fake audio device.

All new features default to Off. Random values are selected once per window
and remain stable across reloads, verification and retries. Combinations can
repeat and are not persisted with imported accounts.

These features do not establish an authentic hardware identity. Canvas/audio
wrappers are observable; clean frames, workers, alternative APIs and unmodified
GPU/font/network signals may expose differences. The local tests deliberately
use an unmodified child realm as a reference. Synthetic output changes do not
prove that a remote fingerprinting service will assign another Visitor ID or
that accounts will be treated as unrelated.

### Number of configurations

- Eight device presets × six regions × two color schemes × two motion
  preferences × two contrast preferences = **384 preset combinations**.
- Including Canvas (Off + four variants), WebGL (Off/hidden extension) and
  Audio (Off + four variants): **384 × 5 × 2 × 5 = 19,200 combinations**.
- With one fixed region, those figures are **64** and **3,200**.

These counts exclude legacy/custom combinations, system-default preference
states and Random as a separate output. CPU/RAM are already part of device
presets and are not multiplied again. They count settings, not independently
measured Visitor IDs, physical devices or supported account counts.

### Implementation and validation

`fingerprint-runtime.js` applies target-scoped Chromium emulation through
Electron's debugger before the routed site loads. A local `about:blank`
document first initializes the renderer: testing found that sending device
metrics to an uninitialized Electron 41 window could terminate the test
process. Device pixel ratio comparisons allow normal floating-point rounding.
Emulation initialization failure blocks that setup; losing the owned debugger
closes the setup session. Existing debugger ownership is not replaced.
Sandbox/context isolation and disabled Node integration are retained.

The installed Hub is still **1.2.33**, with embedded Electron **41.1.1**.
A fresh extraction matched all nine hashes and the previously reviewed source
byte for byte. The compatibility guard/baseline remain unchanged.

- **43 Node tests**: original regression/compatibility/offline checks plus
  setting forwarding, 48 device/region pair checks, invalid profiles, runtime
  failure/cleanup, diagnostics and closing a session after emulation loss.
- **107 isolated Electron cases**, each loaded twice: all fixed choices,
  all 48 device/region pairs, legacy/default settings and combined overrides.
  A synthetic loopback HTTP server checked request language. External
  HTTP(S)/WebSocket traffic was blocked.
- Real Chromium checks covered Date DST offsets and Intl locale, viewport/DPR,
  touch pointer type, CSS media, color depth, stable Canvas readback/PNG export,
  unchanged visible canvas pixels, AudioBuffer read/copy behavior and WebGL
  rendering. Four distinct outputs were observed for the synthetic Canvas
  fixture and four for the synthetic audio fixture.
- Syntax checks passed for all JavaScript files. Both guards passed against the
  installed ASAR in isolated Electron. Enrollment v1 and synthetic Store
  import/backup/fsync-failure checks passed using the existing scripts; their
  historical host/Store sources still match the current reviewed files.
- Run `node --test test-regressions.js test-compatibility.js test-preload.js test-offline.js`.
  Run `electron.exe test-electron.js` only with a separate Electron 41.1.1
  runtime. The latter writes isolated test data under `%LOCALAPPDATA%\Temp\opencode`.

No live signup, game operation or Visitor ID test was performed. Source review
and local Chromium tests are not live-service compatibility tests.

### Install 1.9.0

Finish/cancel setup, then use **Plugins → Custom plugins → Import .zip** with
`zsb-account-setup-1.9.0.zip`. This unsigned local build needs **Settings →
Allow unverified plugins**. Restart Hub, enable Account Setup and check
**Compatibility OK**. Select a device preset and a region before opening the
next signup window. Optional signal experiments can be enabled individually.

## Version 1.8.0 — independent experimental browser values

The Account Setup panel now offers separate **Off**, **Random** and fixed-value
controls for reported memory, language and screen size, alongside the CPU control:

- CPU: 2, 4, 6, 8, 12, 16, 24 or 32 logical cores.
- Memory: 1, 2, 4 or 8 GB (the browser API's capped values, not actual installed RAM).
- Language: en-US, en-GB, pl-PL, de-DE, fr-FR or es-ES.
- Screen: 1280×720, 1366×768, 1536×864, 1600×900, 1920×1080,
  2560×1440 or 3840×2160.

New controls default to **Use legacy toggle**, which follows the existing
`fingerprintExtras` checkbox and preserves its original random pools. Explicit
Off/Random/fixed choices override that checkbox independently. With default
settings, all overrides remain off. Choose Random in each desired control
before opening a new signup window. Choices are drawn once with `crypto.randomInt`
and retained for that window, including reloads, verification and retries.
Opening another window draws again; values and whole combinations can repeat.

The preload also reports a frozen language list with its base-language fallback
(for example `de-DE, de`) and keeps the reported available screen area within
the selected dimensions. Invalid settings fail before opening a route; invalid
encoded profiles apply no overrides and report an error.

These are experimental browser-reported fingerprint inputs, **not a Visitor ID
reset**. No Visitor ID change or unlinkability has been measured. Language
overrides do not change HTTP headers, timezone or Intl locale; screen overrides
do not resize the actual window or change device pixel ratio. Other fingerprint
surfaces, workers and later Hub sessions can still expose different values.
The chosen profile is not persisted per account.

The installed ASAR was freshly extracted for this release: Hub **1.2.33**,
embedded Electron **41.1.1**. All nine integration files are byte-identical to
the previous 1.2.33 review and match the existing complete baseline. No new
compatibility profile was necessary; the guard and baseline are unchanged.
The host's choice-setting validation supports the new manifest options.

Validation for 1.8.0:

- `node --test test-regressions.js test-compatibility.js test-preload.js test-offline.js`:
  **36 passed**. Includes independent overrides, all fixed manifest choices,
  old settings, invalid profiles, random-pool boundaries, stable retries,
  retained sandbox flags, route checks and session/counter preservation.
- `node --check` passed for every plugin JavaScript file.
- Separate Electron **41.1.1**: **29 local HTML cases**, each loaded twice,
  covering every fixed choice, combined random choices, legacy settings and
  invalid input. HTTP(S)/WebSocket requests were blocked; sandbox and context
  isolation were retained, and renderer `require` remained unavailable.
- `zsb-compatibility-electron-check.js`: both plugins' guards passed against
  the actual installed ASAR using synthetic contexts.
- `zsb-plugins-handoff-check.js`: enrollment v1 passed with mocked APIs.
  Its historical 1.2.30 label remains applicable to the tested contract:
  current `host.js` is byte-identical to that review.
- `zsb-store-1.2.31-check.js`: synthetic import/reload, backup recovery and
  simulated fsync-failure checks passed. Its historical Store source is
  byte-identical to the currently extracted 1.2.33 Store.

No real account registration, account import or game operation was tested.
The installed plugin, active Hub data and ASAR were not modified.

### Manual installation and settings

1. Finish or cancel any current setup session.
2. In Hub, open **Plugins → Custom plugins → Import .zip** and select
   `zsb-account-setup-1.8.0.zip`. This local build is unsigned and requires
   **Settings → Allow unverified plugins**.
3. Restart Hub, enable Account Setup and check for **Compatibility OK**.
4. Select the desired experimental controls, then open routed signup.
   Settings affect the next window; cancel the current window first to redraw.

## Version 1.7.0 — compatibility guard

At each plugin enable (including Hub startup), nine selected integration files
are read from the app directory/ASAR and SHA-256 checked against complete
reviewed profiles in `compatibility-baseline.json`. The reviewed profiles cover
Hub 1.2.30, 1.2.31 and 1.2.32 with Electron 41.1.1. A future version number is
allowed if the checked source still matches one complete profile, the
package/context versions agree, and required Hub/Electron APIs exist.

The guard runs before loading internal Hub modules or binding the account
setup adapter. It never executes changed source to infer compatibility,
downloads code or silently approves new hashes. Export availability and the
live host's import/routing functions are additionally checked before setup.

- **Compatibility OK** appears in the tab after a successful startup check.
- **Compatibility BLOCKED** prevents setup startup on an unknown integration,
  missing/unreadable checked file, runtime change or missing required API.
  The compatibility check itself does not register a signup session, modify
  accounts/settings, contact the game or submit credentials.
- Use **Copy compatibility report** and send the report with the new Hub
  version for review. It contains version labels, relative integration paths,
  hashes and API names, not account data or secrets. There is no force-run
  override. Existing Hub clicking is unaffected by a blocked startup.
- Any full-file edit (even comments) can block conservatively. The nine files
  do not cover all transitive dependencies, third-party plugin changes or
  live site behavior. This cannot establish compatibility with *every* update.
- Restart Hub after updating and re-enable the plugin. It does not watch or
  hot-reload source files while Hub is running.
- Versions older than the supplied reviewed source profiles are not
  automatically allowed merely because older releases of this plugin supported
  their version numbers.

Hub 1.2.32 changes idle route-window cleanup and closes the panel in the tray.
The reviewed partition, proxy-auth registration, host dispatch, import/store
and core APIs used here retain their contracts. Signup windows keep sandbox,
context isolation and Node integration disabled. Settings/counters and the
in-memory password workflow are unchanged; no fingerprint features were added.

Validation: `node --test test-regressions.js test-compatibility.js test-preload.js
test-offline.js` (29 tests). An isolated Electron 41.1.1 process also read the
actual installed 1.2.32 ASAR and passed both plugins' startup guards using
synthetic contexts, without booting Hub or making game requests. Existing
Store and cross-plugin handoff checks use synthetic accounts only.

## Historical changes

Version 1.7.1 adds the reviewed Hub 1.2.33 profile with Electron 41.1.1.
Only transport.js changed among the nine checked files: the transport now
adds Origin to non-GET `/api/auth/` requests without an explicit external URL.
The route/partition, proxy-auth registration and account-import contracts are
unchanged. No signup or fingerprint behavior was changed. Unknown changes
still block; this is not a force-run workaround.

All 29 Account Setup and 45 Auto Grind tests passed, plus mocked tests of the
actual extracted 1.2.33 transport and both guards reading the installed ASAR
through isolated Electron. No live signup, account import or game operation
was performed.

Version 1.2.3 registers the signup partition with Hub's proxy authentication
handler before loading the page. This may fix authentication when multiple
proxy routes share one gateway but use different usernames. It is unverified
in a live Hub and does not itself test the exit IP or ensure fail-closed
behavior in every scenario.

Version 1.3.0 adds an optional experimental CPU value in the signup window
using Electron's executeInMainWorld with context isolation and sandbox retained.
It defaults to off and checks the reported value after page load. The feature
has not been tested in the live Hub. It is limited to the signup window and
does not modify subsequent Hub sessions or requests. A changed fingerprint
does not prove that accounts cannot be linked or guarantee ban avoidance.

Version 1.4.0 adds a local password entry window and an explicit fill button.
The password is held in plugin memory until the plugin stops and passed to the
signup page when the user requests filling; the page and Electron necessarily
receive it. It is not saved by this new code, but cannot be securely wiped from
JavaScript memory and could be exposed to a compromised application or page.
Username and Gmail alias counters are saved in the Hub settings and advance
only after an account is successfully imported into the Hub. This does not
submit the form, solve challenges, or read email. These changes have not been
tested with real credentials or inside the live Hub.

Version 1.5.0 adds CPU values 6, 12 and 16 and an option to choose one of the
six values randomly when a signup window opens. Selections may repeat and no
unique visitor ID is guaranteed. The random selection is not persisted per
account and does not apply to later Hub sessions.

Version 1.6.0 optionally randomizes reported memory, language and screen
dimensions in the signup window. It verifies these exposed values after load.
This does not prove that every fingerprint component changed, that the values
are consistent with actual browser/device features, or that visitor IDs are
unique. Later Hub windows and network requests do not use this profile.

Version 1.6.1 fixes account handoff: the imported session is preserved before
counter settings are saved. Counter failures report the expected next numbers;
the two settings are not an atomic transaction and may need manual correction.
Post-save panel/Auto Grind failures no longer turn a successful import into an
apparent failed import. Form filling shares the operation lock with verification
and import, checks origin/path inside the renderer immediately before accessing
fields, and supports semantic username/new-password selectors.
Verification links use the same endpoint/token checks for clipboard and CLI.
Route polling now waits for the previous check to finish; simultaneous checks
share only the in-flight proxy lookup, without caching later results.
Password-window load failures are handled and setup errors retain safe details.

Run `node test-offline.js` and `node --test test-regressions.js`.
Regression tests use mocked Hub/Electron sessions and synthetic form values;
they do not establish live compatibility, fingerprint effectiveness, actual
proxy exit IP, or detection of proxy-credential changes on an unchanged gateway.

Version 1.6.2 fixes decoding of the experimental profile in sandboxed preloads:
Electron's browser Buffer does not support the `base64url` encoding name.
The decoder normalizes URL-safe characters and uses `base64`. The preload now
exposes a read-only diagnostic status (no privileged functions), and the window
reports individual CPU/RAM/language/screen mismatches in a single read.

The original failure and the fix were reproduced in an isolated Electron 41.1.1
runtime, matching the version identified in the installed Hub executable.
Local HTML tests covered extras with CPU off, CPU plus extras, persistence
across document reload, invalid input diagnostics, and retained sandbox/context
isolation with Node integration disabled. Network HTTP(S) requests were blocked.
This was not a live Case Clicker signup or Visitor ID test.
Run `node --test test-regressions.js test-preload.js` for the Node regressions.

Version 1.6.3 adds Hub 1.2.30 after reviewing its installed plugin host,
transport, core account APIs, store and panel RPC. This Hub still embeds
Electron 41.1.1. Counter-setting failures now also recognize the host's
`{ ok: false }` response, not just exceptions, while preserving an imported
account's session. Existing settings and signup profiles are retained.
The Auto Grind enrollment protocol remains version 1 and is supported by the
local Auto Grind 1.1.0 build. No live account operations were used for validation.

Version 1.6.4 adds Hub 1.2.31 compatibility. Its plugin host, transport, auth,
engine, core RPC and panel preload are byte-identical to the reviewed 1.2.30
files. Electron remains 41.1.1. The changed Store retains saveAccounts/get and
adds fsync plus accounts.json.bak recovery. Import was checked against that
actual Store source in a temporary directory with synthetic accounts, including
reload, backup recovery and a simulated fsync failure. No user account data
was accessed by these tests. Regression fixtures now target Hub 1.2.31.

The login window retains sandboxing, context isolation and disabled Node integration. This plugin creates and imports
accounts and may start clicking after import, so do not run a live test without
understanding those effects and the site's account limits.

The proxy parser tests are offline and do not verify actual network routing,
proxy authentication, token handling, Cloudflare, or account import in the app.
