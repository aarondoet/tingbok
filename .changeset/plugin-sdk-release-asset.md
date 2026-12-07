---
"tingbok": minor
---

Added the plugin SDK as a release asset. Every GitHub Release now includes `plugin-sdk-<version>.tgz` with its `.sha256` checksum, so a plugin can be developed outside this repository: install the tarball and its peer dependencies, then run `tingbok-plugin i18n` to generate the message module. The developer guide describes the setup, the test preset and the conformance checks.

The SDK's component texts and message runtime now ship inside the package, so a plugin's components render with the same texts as the app. New for plugin authors: `setContextProvider` and `I18nContext` from `@tingbok/plugin-sdk/i18n`, which a plugin's tests use to set the locale.
