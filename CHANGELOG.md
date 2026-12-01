# Changelog

## 1.11.2

Reconcile the local stability archive named `zsb-account-setup-1.11.1.zip`
with the different public 1.11.1 build. The new version retains the public
browser-based decoder, invalid-input regressions, and pinned Electron runner.
The source import is recorded now; it does not reconstruct past Git commits.
Archive SHA-256:
`fb7d6b5c783e0352e0e53e506d6a168f7914f244963ca338235794067d4bbf54`.

- Cancel routed initialization and bound native, renderer, and enrollment waits.
- Preserve successful imports when cleanup or notifications fail; bound account
  ID allocation and roll back only the attempted account after storage failure.
- Prevent stale setup/import completions from unlocking newer enrollment.
- Share local-dialog cleanup for load failures, renderer crashes, and IPC.
- Keep password entry memory-only without exposing a privileged main-world bridge.
- Retain email history in memory after read/write failures and retry on shutdown.
- Handle split UTF-8 in the companion bridge, limit request bodies, reject
  browser-origin requests, and bound connection shutdown.
- Include the archive's stability tests in the existing regression entry point,
  alongside the public decoder regression (84 offline tests total).
- Add the password-dialog and renderer-crash fixture to the pinned Electron
  runner, using observable DOM readiness and temporary-data cleanup.

The local archive and public build used the same version for different changes.
Neither existing release is overwritten. Reviewed Hub compatibility profiles
are unchanged.

## 1.11.1

- Fix profile decoding in newer sandboxed Electron preloads, where the legacy
  `Buffer` global is unavailable. Use browser `atob` and strict UTF-8 decoding.
- Add regression coverage for decoding without Buffer and rejecting invalid
  base64 or UTF-8 before applying profile settings.
- Add a pinned Electron 45.5.0 test runner with temporary-data cleanup for the
  existing profile, email, and nickname integration scripts.
- Make dialog tests wait for observable DOM state rather than assuming an
  ordering between IPC delivery and JavaScript execution.
- Add Windows integration CI, issue reporting, and tag-triggered preview releases.

The Hub compatibility profiles are unchanged. Component tests on a newer
standalone runtime do not establish compatibility with a newer Hub build.

## 1.11.0

Initial public snapshot of the continued project, based on the local archive.
Earlier feature and validation history is preserved in [COMPATIBILITY.md](COMPATIBILITY.md).
