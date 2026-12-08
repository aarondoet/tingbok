# Protocol fixtures

A corpus of protocols that the document format's tests read (`src/lib/syntax/corpus.test.ts`).

- `realistic/`: canonical protocols as the editors write them. Each round-trips byte for byte through `serialize(parse(text))` and lints clean.
- `pathological/`: canonical protocols that stress the format (empty files, broken front matter, fences inside fences, deep nesting, a 120-item agenda, unicode, reference links) or that trigger one core rule each.
- `variants/`: non-canonical spellings (CRLF line endings, `*` bullets, tilde fences, and so on). The test asserts that each one is not canonical, that one serialisation reaches a fixed point and that its diagnostics stay the same.
- `expected.json`: the rule IDs each file must lint to, sorted with duplicates. A file that is not listed must lint clean.

The contributions the protocols use are test-only (a motion fence, a body-less `result` fence and a raw block whose lint hook throws), defined in the corpus test. The built-in plugins are not needed for the corpus.

To add a protocol: put it in the folder that describes it, make sure it is canonical (`npm test -- corpus`, or run the serialiser on it), and list its diagnostics in `expected.json` if it has any.
