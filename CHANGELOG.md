# Changelog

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
