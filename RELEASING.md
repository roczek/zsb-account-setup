# Publishing a preview

1. Update `plugin.json`, `package.json`, the lockfile, and relevant release notes.
2. Run `npm run check`, `npm test`, and `npm run test:electron`.
3. Commit and push the changes.
4. Create and push a tag matching the manifest, such as `v1.11.1`.

The tag-triggered workflow validates the version, runs Node and Electron
tests, packages committed files, and publishes a community preview with
SHA256SUMS. Existing releases are not overwritten.

Keep the original author's attribution and license. Explain host compatibility
changes separately from component-test results. The ZIP remains unsigned.
