---
name: add-plugin
description: Create a new plugin (built-in or fixture) with its manifest, server context usage, own database schema, actions, messages, settings and tests, using only the public SDK.
---

# Add a plugin

Read `.claude/rules/plugins.md` first. A built-in plugin uses only the public SDK, exactly like a third-party one.

1. **Folder:** `src/plugins/builtin/<name>/` with `manifest.ts`, `server.ts`, `client.ts` (if it has UI), `schema.ts` (its tables, in its own PostgreSQL schema), `messages/en.json` and `messages/de.json`, `docs/en/*.md` and `docs/de/*.md`.
2. **Manifest:** id `builtin:<name>`, `version`, `apiVersion` (the SDK range), dependencies (required or optional), permissions it declares, settings schema (Valibot; `secret` fields are encrypted), hooks it implements, slots and routes it contributes.
3. **Register it** in `plugins.config.ts` (append at the end; the file is append-only).
4. **Server context:** read other data only through `ctx` (`ctx.protocols.read…`, `ctx.people`, hooks). Never import core tables or another plugin's tables. Its own database access uses `ctx.db` (its own role and pool).
5. **Actions** (client calls): register each with a Valibot schema and a permission; the client calls them through `callPluginAction`. Writes run in one transaction; side effects go through the outbox (`after` hooks, jobs).
6. **Messages and docs** complete in `en` and `de`. The guide is `docs/<locale>/<name>.md` with the front matter `title`, `order` and `audience`, and `docs: { dir: "docs" }` in the manifest; `npm run docs:completeness-check` checks it.
7. **Tests:** the SDK testkit conformance suites, unit tests of its logic, integration tests against its schema (role isolation: it cannot read core tables), component tests for its UI, an e2e journey, a multi-instance test if it holds shared state, and confidentiality tests for every read path that touches protocol text.
8. Add the API snapshot for its public API, a changeset, and run `npm run verify`.
