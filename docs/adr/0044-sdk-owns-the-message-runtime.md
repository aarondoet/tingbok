# ADR 0044: The plugin SDK owns the message runtime and its component texts

- Status: accepted
- Date: 2026-12-07

## Context

The SDK's components (`@tingbok/plugin-sdk/ui`) take their texts from messages such as `ui_close`, through `virtual:i18n/m/<key>` imports that the host's build resolves. The compiled modules of those messages call the message runtime (`msg`, the MessageFormat functions and the locale chain), which lived in the host under `src/lib/i18n/`. A plugin developed outside this repository installs the packed SDK and no host code, so it could not render a single component: the texts and the runtime were both missing from the package.

## Decision

- The message runtime moves into the SDK: `runtime.ts`, `functions.ts` and `locales.ts` in `packages/plugin-sdk/src/i18n/`. Their only host dependency was the Temporal accessor, which the SDK already provides, so they import it from the SDK. The host keeps re-export modules at the old paths, so the generated code and the imports across the application are unchanged.
- The 62 `ui_*` messages of the components move from `messages/*.json` into `packages/plugin-sdk/messages/*.json`. They are core messages (source 0), so the host's build reads that folder beside its own, and keys must stay unique across both.
- The SDK build compiles its own catalogue into `dist/catalogue/`, using the same compiler as the host, with imports that point at the runtime shipped in `dist/`. The testkit's Vite preset resolves `virtual:i18n/m/<key>` to that catalogue by default, so an external plugin needs no host folder.

## Consequences

- Message keys of core and of the SDK share one namespace. A key defined in both is a build error.
- The SDK build depends on the host compiler at build time (not at run time), and the packed catalogue is checked by the pack-smoke job.
- Changing the runtime is an SDK change under its SemVer: the runtime's behaviour is public once a plugin relies on it.
- `@tingbok/plugin-sdk/i18n` exports `setContextProvider` and `I18nContext`. The host sets the locale through them, and a plugin's tests do the same.
