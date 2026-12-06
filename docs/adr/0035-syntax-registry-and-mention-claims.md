# ADR 0035: The syntax registry, the inline tokens and mention claims collected by tier

- Status: accepted
- Date: 2026-12-06

## Context

Plugins extend the document format through syntax contributions: block types, checkbox states, inline triggers, identity namespaces and lint rules. Their registrations must not clash, or a protocol could mean two things. The generic inline tokens `@name`, `#tag` and `[[ID]]` belong to the host. `@name` is resolved through the `mention.resolve` hook, with four priority tiers: the field owner, the protocol's providers, the people registry, and the core user directory. A name that two providers of the same tier claim for different people is ambiguous and stays unresolved.

The hooks engine (ADR 0033) had only a `resolve` mode: the first handler that answers wins. The SDK declared `mention.resolve` with one handle and one claim, so the tiers and the ambiguity rule could not be expressed. The parser is synchronous and pure, while the hook is asynchronous and server-side.

The project owner decided three things before the code was written:

- resolution runs in a separate pass after the parse, and the parser stays pure and synchronous;
- the four tiers apply in a fixed order, including the people registry;
- the hook contract changes to collect the claims of every provider, each claim naming its tier.

## Decision

### A `collect` hook mode

- `collect` is a hook mode next to `resolve`. Every active handler runs in order (core first, then the plugins in dependency order, then priority). Each result that is not `undefined` is kept, and `run` returns the list.
- A handler that throws or times out is logged and skipped, as for `resolve`. The timeout is the same per-call guard.
- `mention.resolve` and `mention.suggest` are collect points. Their context is `{ name | query, field?, protocolId, typeId }`. A `mention.resolve` claim is `{ tier, kind, id, label, pluginId }`; `mention.suggest` returns a list of claims per handler.

### Mention tiers and ambiguity

- The best tier with a claim decides: `field`, `protocol`, `registry`, `directory`, in that order.
- Within that tier, claims that name the same person (the same `kind` and `id`) resolve; claims that name different people make the name ambiguous, and it stays unresolved with `core/ambiguous-mention`. An unknown name gets `core/unresolved-mention`. Both are warnings.
- `mention.suggest` results are ranked the same way: by tier, then label, then id. The same person from two providers is listed once, under the better tier.

### Resolution after the parse

- The parser emits `mention` nodes with the raw name. `resolveMentions` (pure, given a resolver) fills in each node's choice and returns the warnings. The resolver is an injected function; the server gives one built from the hooks engine (`plugin-runtime/mentions.ts`), so the syntax layer never imports the engine.
- A name is asked once per context (field and name).

### Inline tokens and the registry

- `@name` and `#tag` are an mdast pass after the parse. Code, HTML, links, images, definitions and footnote references are not read. A text node whose value differs from its source (an escape or an entity) is left whole, so `\@name` stays literal.
- A token is a node of its own with its source `value`, so a serialiser can write it back.
- `createSyntaxRegistry` checks every contribution against the others and reports all conflicts in one `SyntaxRegistryError`: block types and aliases, abbreviation names, checkbox characters (core owns the five core status characters), inline triggers (core owns `@`, `#` and `[[`), identity namespaces and front-matter keys bound by `at`, lint rule IDs and aliases, and the reserved field names `lint-ignore` and `reason`. It also checks what a single contribution must satisfy: a schema for a block type, and the `bare` and `body` combinations.
- The parse fingerprint covers the parser version, the status characters and the inline triggers (their string, pattern and flags). The parser version is `2`, which clears the cached block parses.

## Consequences

- The hooks engine gains a mode. Its tests cover collect, error handling and the registration check. The SDK's `Hooks` type gains a `collect` method; `RunResult` of a collect point is a list.
- The people registry (P8-0) only has to register its claims in the `registry` tier. Until then the tier is empty and the core user directory answers.
- A plugin trigger competes with `@` and `#` by position, and the earlier match wins. Equal starts go to the earlier rule, core first.
- Merging `#tag` into a block's `tags` and the lint rules that read mentions are later tasks (P4-7 and the todo plugin); this ADR does not decide them.
- The plugin registry (P3-2) does not yet call `createSyntaxRegistry`, so enablement does not check the syntax conflicts yet; wiring it in is part of the first task that enables a syntax-contributing plugin.
