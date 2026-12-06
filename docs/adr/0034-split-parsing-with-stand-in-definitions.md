# ADR 0034: Split parsing stays exact through stand-in definitions

- Status: accepted
- Date: 2026-12-06

## Context

The document format is Markdown parsed with unified and remark (micromark underneath), extended by the in-repo wiki-link and task-status syntax (ADR 0031). Editors and live lint parse on every change, and a long protocol is slow to parse in full each time. The format therefore has two paths that must give identical results:

- the **full parse** parses the whole text at once. It is the reference, and publishing uses only it;
- the **split path** cuts the text at agenda headings (level-2 ATX headings at column 0 outside code fences and HTML blocks), parses each block on its own, keeps the parses in a per-session cache, and combines them.

The split path must equal the full parse in the tree, including positions, for every document.

Measurement with the parser in this repository showed a context dependency. micromark decides whether `[label]` is a link reference by looking up the label among the definitions of the document (`parser.defined` in `micromark-core-commonmark`'s label-end construct), and `micromark-extension-gfm-footnote` does the same for `[^label]` with its own list. The definitions are collected during tokenization, so they include those in other blocks. For example, the block `## A` followed by `See [foo].` parsed alone gives plain text, while the whole document, where `[foo]: http://x` sits in another agenda item, gives a link reference. A block's parse therefore depends on definitions outside the block, and a cache keyed by the block's text alone cannot be exact.

Three designs were considered:

1. **Parse blocks alone and fix the references afterwards.** Cheap, but not exact: rewriting text into references after the fact would have to reproduce micromark's rules for brackets, escapes and nesting.
2. **Give every block all definitions of the document, and key the cache by them.** Exact and simple, but any definition edit re-parses every block that has a bracket.
3. **Give every block the definitions whose labels its text could use, and key the cache by what was given.** Exact, and a definition edit re-parses only the blocks that use its label.

## Decision

**Splitting** is conservative. A `##` line is a split point only when the scanner is certain that it is a top-level heading. The scanner tracks fenced code (CommonMark's rules for fence length and closing), HTML blocks (start conditions 1 to 5 by their end markers; start conditions 6 and 7, which may also be paragraphs, until a blank line) and front matter. Until a blank line after an uncertain HTML start, it splits nothing, but it still looks for fences and raw HTML starts. A fence opened with one to three spaces of indentation may sit inside a list item, which a column-0 heading ends together with the fence; after such a fence the scanner splits nothing. A missed split only costs granularity, never a result. A property test checks that every split point is a top-level level-2 heading of the full parse.

**Definitions.** Every block's parse reports its definitions, link reference definitions and footnote definitions, at any depth. Their keys are the normalised labels that micromark matches (whitespace collapsed, case folded, the same function as micromark's).

**Stand-ins.** A block is parsed with a stand-in for each label that another block defines and that the block's text could use. The candidates are the labels of every bracketed span of the block's text, read as a link label and, with a leading caret, as a footnote label. The stand-in is `[label]: #` or `[^label]: #`, placed after the front matter (the front matter must stay first), followed by a one-line HTML comment (`<!---->`) and a blank line. The comment is needed because a footnote definition takes indented lines after a blank line too. The stand-ins are removed from the result, and the positions after them are moved back by their length and line endings. Stand-ins are used only to make the parser see the labels; they never appear in the result.

**Cache.** The session's cache holds one entry per distinct block text. An entry holds the block's tree (positions relative to the block), its definitions, and the keys of the stand-ins it was parsed with. An entry is reused only while the document still needs exactly those keys; otherwise the block is parsed again. The fingerprint of the parse rules (the parser version and the status characters) is part of the cache's key, and a change of it clears the cache. Two blocks with the same text share one entry.

**Combine.** The combined tree is a view. The block trees are never changed or copied: a position is offset by the block's start and line offset when it is read. Materialising the view as one tree (for the equivalence tests and for callers that need a plain tree) copies the nodes.

## Consequences

- `combine(parseBlocks(text))` equals `parse(text)` for every document tested: 1500 generated documents with references, footnotes, fences, HTML, front matter and both line endings in every test run, and 20,000 to 200,000 random documents per check during development. The equivalence is checked in tree and positions. Serialisation and the fixture corpus are not yet available to compare, and will join the check when they exist.
- An edit to one block's text re-parses exactly that block (one parser run), unless the new text uses a label that another block defines, which costs one more parse for the block's stand-ins. An edit to a definition re-parses the blocks whose text uses its label. Undo re-parses one block, as the block's text is a cache miss.
- The stand-in mechanism relies on micromark's definition handling. The equivalence tests are what keeps it correct; they must cover any new syntax that behaves like a reference (for example a new label form).
- A document with an indented fence stops splitting after it. Its editors lose the cache benefit for the rest of the document, but not correctness.
- The fingerprint covers only the parser version and the status characters until the syntax registry supplies its own fingerprint; the cache key then gains the registry's contributions without a change to the cache.
- Worth revisiting if micromark changes how it records definitions or footnotes, or if a cheaper exact way to read a block's definitions becomes available. The stand-in approach would then be replaced without changing the cache's contract.
