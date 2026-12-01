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

For renderer, form, or preload changes, run `npm ci` followed by
`npm run test:electron`. The runner uses pinned standalone Electron 45.5.0,
temporary data directories, and the existing synthetic fixtures.
State separately whether you ran these integration checks.

The development runtime is separate from the historical Hub compatibility
profiles; passing component tests does not authorize a new host profile.

Preserve the original author's attribution and license notices. Explain host
contract changes when proposing new compatibility profiles.

Useful contributions include clearer host API documentation and reproducible
reports of compatibility changes.
