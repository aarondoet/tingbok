---
paths:
  - "src/lib/remote/**"
---

# Remote functions

All client↔server request/response calls are SvelteKit remote functions (`query`, `command`, `form` from `$app/server`). Only these use `+server.ts` routes instead: the collaboration WebSocket, file upload and download, PDF export, REST and webhooks, ICS feeds, auth routes and health checks.

- **Files:** `src/lib/remote/<topic>.remote.ts`, with `src/lib/remote/<topic>.schema.ts` beside it exporting the Valibot schemas. The client imports the schema for `form.preflight(schema)`.
- **Every remote function:**
  1. validates its input with its schema (never `'unchecked'`);
  2. checks a permission with `requirePermission()` before reading or writing anything, or states why it needs none (`noPermission: "<reason>"`; only for functions anyone may call, such as choosing the language);
  3. runs in **one transaction** when it writes;
  4. emits audit events for security-relevant writes;
  5. queues side effects through the outbox, never performs them inline.
- **Form fields arrive as strings.** Form schemas transform them (`v.pipe(v.string(), v.isoDate(), v.transform(...))` for dates; codecs in `#lib/time/valibot.ts`). Temporal values travel through `query` and `command` arguments and results via the `transport` hook in `src/hooks.ts`.
- **Forms work without JavaScript.** Pages that must work without JavaScript use remote `form`s for mutations; they also work as plain POSTs.
- **Wrappers:** build every remote function with `remoteQuery`, `remoteCommand` or `remoteForm` from `#lib/server/remote-functions.ts`, never with `query`, `command` or `form` directly. They check the permission (or keep the `noPermission` reason), open the transaction (`write: true`) and give the handler the actor, the policy, the request and the transaction.
- **Typed errors:** refuse with `raise(code)` from `#lib/server/errors.ts` (codes in `#lib/errors.ts`), never with a bare `error(status)`; the client gets `App.Error` with `code` and a localised `message`. Field problems in forms go through `invalid(issue.<field>(…))`.
- **Names:** only `<topic>.remote.ts` may match SvelteKit's remote pattern (`remote.*` or `*.remote.*`); its tests are `<topic>.test.ts` or `<topic>.integration.test.ts`.
- Keep the remote function thin: parse, authorise, call a server function in `src/lib/server/...` that takes the transaction and the actor, return a DTO. Never return internal protocol text except through `readProtocolText`.
- Follow the `add-remote-function` skill for the file trio and its tests.
