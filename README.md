# Routed Account Setup for ZSB Hub

[![CI](https://github.com/roczek/zsb-account-setup/actions/workflows/ci.yml/badge.svg)](https://github.com/roczek/zsb-account-setup/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A JavaScript/Electron plugin that opens account setup through a selected
ZSB Hub proxy or WireGuard route, then imports the account on that route.

## Features

- Routed setup windows and route checks before sensitive operations.
- Local nickname and email entry, plus-address aliases, and alias history.
- Session handoff and counter recovery after partial persistence failures.
- Optional handoff to [Auto Grind](https://github.com/roczek/zsb-auto-grind).
- Compatibility checks against reviewed Hub integration files.
- Experimental browser-profile settings, documented in [COMPATIBILITY.md](COMPATIBILITY.md).

## Install and use

ZSB Hub is currently in **closed beta**. These plugins are intended for existing
beta participants; arrange Hub access with the beta organizer.
[Testing and contributing without Hub access](https://github.com/roczek/roczek/blob/main/BETA-TESTING.md).

Install ZSB Hub first using the [Hub download repository](https://github.com/GothGirlZSB/zsb-hub-releases)
and its [latest release](https://github.com/GothGirlZSB/zsb-hub-releases/releases/latest).
The Hub README includes Windows installation instructions; release notes list
the available platform downloads. The plugin's compatibility guard still applies.

1. Download the named plugin ZIP from [Releases](https://github.com/roczek/zsb-account-setup/releases).
2. Finish or cancel an existing setup session.
3. In Hub, choose **Plugins → Custom plugins → Import .zip**.
   This community build is unsigned and needs **Allow unverified plugins**.
4. Restart Hub, enable Account Setup, and check **Compatibility OK**.
5. Select a route. Use **Set local nickname**, **Set local email / history**,
   and the local password entry before filling the routed signup form.

The plugin depends on Hub internals and reviewed Electron **41.1.1** behavior.
Experimental profile controls default to off. Full installation details,
compatibility history, data handling, and feature limitations are in
[COMPATIBILITY.md](COMPATIBILITY.md).

## Development

Requires Node.js 22+ and Git. The fast Node tests need no dependencies.

```sh
npm run check
npm test
npm run package
```

The Node suite contains **84 tests**. It covers routing, form
validation, IPC sender checks, profile handling, persistence, and compatibility
with synthetic data and mocks.

Run the existing renderer and local-dialog suites with a reproducible,
separate development runtime:

```sh
npm ci
npm run test:electron
```

This installs pinned Electron **45.5.0** for development and runs all four
integration scripts with temporary data, local fixtures, and cleanup.
The profile suite covers 107 cases, each reloaded; the other scripts
exercise the email, nickname, and password dialogs, including password-renderer
crash cleanup.

These are component regression tests on a newer standalone runtime, not a
change to the plugin's Hub compatibility policy. The reviewed host profiles
still require Electron **41.1.1**. Historical host validation remains in
COMPATIBILITY.md. No live signup is performed.

The GitHub workflow runs these integration suites on Windows. The Node suite
also runs on Linux.

Packaging creates `dist/zsb-account-setup-1.11.2.zip` from committed files in `HEAD`.

See [CHANGELOG.md](CHANGELOG.md) for changes since the initial public snapshot.

## Maintenance and attribution

Originally created by **Rowan Kavanagh ([rowkav09](https://github.com/rowkav09))**.
Antoni ([roczek](https://github.com/roczek)) is continuing development from
version **1.6.0**, with the original author's permission.

This repository starts from the local **1.11.0** archive. It does not reconstruct
the upstream Git history. The original MIT copyright notice is preserved in
[LICENSE](LICENSE).

See [CONTRIBUTING.md](CONTRIBUTING.md) to report bugs or propose improvements.
