# Contributing

## Reproduce a problem

Open an issue with the plugin, Hub, Electron, and operating-system versions.
Describe the selected settings, exact reproduction steps, expected behavior,
and actual behavior. Use example addresses rather than personal account data.

For compatibility failures, attach the plugin's compatibility report.

## Make a change

1. Fork and clone the repository.
2. Use Node.js 22+; no npm dependency installation is needed.
3. Make a focused change and cover behavioral fixes with a regression test.
4. Run `npm run check` and `npm test`.
5. Explain what you changed and which checks you ran in your pull request.

The Electron scripts require a separate Windows Electron 41.1.1 runtime.
State separately whether you ran those integration checks.

Preserve the original author's attribution and license notices. Explain host
contract changes when proposing new compatibility profiles.

Useful contributions include a portable Electron test runner, clearer host
API documentation, and reproducible reports of compatibility changes.
