# ADR 0031: The wiki-link `[[target]]` is an in-repo micromark extension

- Status: accepted
- Date: 2026-12-06

## Context

The document format parses Markdown with `unified` and `remark-parse`, extended with micromark and mdast extensions. Its reference token `[[T-17]]` points to another item (a todo or a motion) by its ID, without changing that item. The design asks for "one existing wiki-link extension" and forbids a custom tokenizer in the principles of the format, yet it also names the wiki-link as one of the two small in-repo extensions of the syntax package.

Two existing packages exist on npm: `micromark-extension-wiki-link` (0.0.4, last released in 2022) and `mdast-util-wiki-link` (0.1.2, last released in 2023). Both are unmaintained. Using them would also mean checking that their output round-trips the canonical form that the serializer produces.

## Decision

The wiki-link is an in-repo micromark extension with matching mdast handlers. It recognises `[[` followed by one or more characters that are neither `[`, `]` nor a line ending, followed by `]]`. Anything else falls back to ordinary text, and the construct is attempted before the label start, so it takes precedence over a link reference. The mdast node is `wikiLink` with the raw `target` string; it is resolved by ID later, not here.

No third-party package is added for this.

## Consequences

- This is an exception to the rule that the format builds on existing parsers without a custom tokenizer. The tokenizer is about 80 lines and is covered by property tests (round-trip, offsets and never-throws).
- The format keeps no dependency on unmaintained packages for a core token.
- If the format later needs aliases (`[[T-17|label]]`), the grammar is extended in this file, not replaced by a package.
