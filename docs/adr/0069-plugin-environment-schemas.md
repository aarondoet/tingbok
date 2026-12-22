# ADR 0069: Plugins declare their environment with Valibot schemas

- Status: accepted
- Date: 2026-12-22

## Context

ADR 0068 let a plugin declare its environment variables in its manifest with a `kind` (`text` or `outbound`). A plugin could not say more than that: a number had to be parsed by the plugin, a value could not be required, and a secret had no schema. The host's own variables, by contrast, are checked by Valibot schemas in `src/env.ts`.

Valibot schemas are code, so they cannot be written into the generated module that `src/env.ts` reads at build time. That module must stay plain data, because the server and command-line bundles are built with it.

## Decision

- **A manifest declares `env` and `secrets` as maps from a name to a Valibot schema.** `env` holds plain variables; `secrets` holds confidential ones. Each name is upper case, does not end in `_FILE`, and is declared once across both maps.
- **The build collects only the names and the secret flag** into `src/lib/plugin-runtime/generated/plugin-env.ts`. `src/env.ts` declares each plain variable as text (trimmed, or undefined when unset or empty) and each secret as the host's secret (`NAME`, and `NAME_FILE` as for the host's own secrets).
- **The schemas run in the configuration (`resolveConfig`) at startup.** The value passed to a schema is the text of the variable, or the resolved secret. The schema's output is the plugin's value, given as `ctx.env`. Each problem names its variable, and all problems are reported together, as before.
- **The command-line entries read the same schemas.** They get the loaded manifests through `virtual:plugins/manifests` (`src/lib/plugin-runtime/env-schemas.ts`), so `vite.server.config.ts` includes the plugin and message plugins. The app reads them the same way at startup.
- **An outbound allow-list is a schema exported by the SDK** (`outboundAllowList`). Its output is the parsed policy (ADR 0067). The SDK marks the schema, so the host recognises it by identity, not by name. A plugin declares at most one, and `ctx.http` applies it. The parser moved from the host to `@tingbok/plugin-sdk`; the host re-exports it.
- **The two existing variables keep their names and owners**: `CALDAV_ALLOW_PRIVATE` for the calendar and `PRINTER_ALLOW_PRIVATE` for the printers, both declared with `outboundAllowList`.

## Consequences

- A plugin states the value it accepts in Valibot, including required values, numbers and secrets with a minimum length. A value the schema rejects stops the start, as a host variable does.
- `ctx.env` is typed by the manifest's schemas: every entry passes its manifest as `defineServer({ manifest, … })`, and each name is its schema's output. A name the manifest does not declare is a type error. (Amended 2026-12-22: the typing, which this bullet earlier left for later, is now in the SDK. `manifest` is required, and the function-only form of `defineServer` is gone, since nothing is released yet.)
- The command-line bundles now include the plugin manifests and so the plugins' message modules. `npm run build` is the check: `build/config-check.js` must still start, and it does.
- ADR 0068's `kind` field and its build-time validation of values are replaced by this ADR. Its names, owners and the generated module stay.
