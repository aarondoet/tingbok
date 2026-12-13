# ADR 0053: The lint directory is collected through a hook

- Status: accepted
- Date: 2026-12-13

## Context

The lint checks mentions against a directory of people and groups: the handles that resolve, and which of them are archived. The directory belongs to the people plugin (P8-0), and core must not read plugin tables (ADR 0033, the plugin rules). The lint context has had an empty `directory` since P4-7.

The mention hooks answer one query at a time (`mention.resolve`, `mention.suggest`). The lint needs the whole list once per run.

## Decision

- A new collect point, `lint.directory`, with an empty payload. Each provider answers with a list of `{ name, archived? }`, where `name` is the handle without the `@`. Core joins the lists in the order the providers answered.
- The people plugin answers with every person that has a handle and is not merged, and every people group, archived ones flagged. A person without a handle cannot be mentioned and is left out.
- The publish lint and the protocol page load the directory from the hook. The page sends it only to readers who may edit the protocol, because the directory is the people registry and the lint runs only in the editors.
- The command-line linter keeps an empty directory: it runs without a database and has no people registry to read.

## Consequences

- The mention rules (`core/unresolved-mention`, `core/ambiguous-mention`, `core/archived-reference`) are not detected yet, so the directory has no visible effect until they are. They belong to the lint task that owns them (P4-7).
- The directory is loaded for every editor page view and every publish. With a large registry this is a list to keep small; a cache on the bus can follow when the rules need it.
- Plugins may answer the hook too, so a plugin's own directory joins the list.

Related: [ADR 0035](0035-syntax-registry-and-mention-claims.md) (the mention hooks and their tiers).
