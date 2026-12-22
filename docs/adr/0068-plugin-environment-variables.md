# ADR 0068: Plugins declare their environment variables

- Status: accepted; the `kind` of a variable and its build-time checks are superseded by ADR 0069
- Date: 2026-12-22

## Context

The host reads every environment variable in `src/env.ts`, and the startup check validates them all there. Two variables belonged to plugins, `CALDAV_ALLOW_PRIVATE` (the calendar's CalDAV servers) and `PRINTER_ALLOW_PRIVATE` (the printers). ADR 0067 gave every plugin except the printers the CalDAV list, so a plugin that made requests inherited a variable named for another plugin. A plugin also had no way to read its own variables except through the host's configuration, which kept its names in the core.

Plugin manifests are data that the build evaluates before the app starts. The server and command-line bundles are built without the plugin Vite hooks, so they cannot import a module that resolves plugin messages.

## Decision

- **A plugin declares its variables in its manifest** as `env`, by name: `{ kind: "text" | "outbound", secret?: boolean }`. A name is upper case, does not end in `_FILE`, and has one owner. The build (`src/lib/plugin-runtime/build/env.ts`) writes every declaration to `src/lib/plugin-runtime/generated/plugin-env.ts`, plain data with no imports. It is written when the plugins are loaded (at the start of a build or of the development server), and by `npm run plugin:env`, which `check` and `cli` run first.
- **`src/env.ts` merges the declarations with the core variables**, and refuses a name the host or another plugin already declares. A `text` variable is trimmed and is unset when empty. A `secret` variable is read as the host's secrets are: the variable, a `NAME_FILE`, or a file in the secrets directory.
- **A plugin receives its values as `ctx.env`**, read once at startup. A variable that is not set is `undefined`.
- **An `outbound` variable is an allow-list (ADR 0067)**, validated at startup. A plugin declares at most one. `ctx.http` applies the plugin's own list. A plugin without one has the empty policy: no private address and no plain HTTP. A plugin cannot widen its list.
- **The two existing variables keep their names** and move to their owners: `CALDAV_ALLOW_PRIVATE` to `builtin:calendar`, `PRINTER_ALLOW_PRIVATE` to `builtin:printer`. Operators change nothing. Other plugins name their own variables and are no longer governed by `CALDAV_ALLOW_PRIVATE`. This amends ADR 0067 for the plugins' lists.

## Consequences

- A third-party plugin that needs a server on the local network declares its own allow-list and is not affected by the calendar's variable. Its operator names the host in that variable.
- The host no longer lists these variables in `src/env.ts`. A variable a plugin declares is still checked at startup with the same messages, and the configuration check (`npm run config:check`) prints it.
- The build reads plugin declarations from manifests, so a declaration changes the generated module, which is git-ignored. A change to a declaration needs a restart, as for any other variable.
- The `text` kind is a string. A plugin that wants a number or a list parses `ctx.env` itself. Only the `outbound` kind is checked beyond the string, so a typed kind for other values would be a later extension of this contract.
- The SDK's public API snapshots do not include `env`, so a change to a plugin's declarations does not require a snapshot update.
