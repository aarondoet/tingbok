# ADR 0020: Internationalisation through an in-repo MessageFormat 2 compiler

- Status: accepted
- Date: 2026-12-02

## Context

The UI is served in each user's language. Plugins bring their own messages, may add any locale and may translate messages they do not own (language packs), and the most recently enabled plugin should win. Paraglide JS (version 3.2.2, tested) did not fit: it falls back only to the base locale (a missing message renders its key), silently drops locales not listed in its settings, has no notion of runtime source priority, and types every input as `unknown`.

## Decision

Messages are written in MessageFormat 2 and compiled by an in-repo compiler at build time (`messageformat` parses them and is never shipped). Each message compiles to its own tree-shakable module with a typed signature. At runtime a key resolves by the locale chain first (the locale, its parents, `en`, `de`, then every other locale alphabetically) and then by source priority (the most recently enabled plugin first, core last). Core and built-in plugins are complete in English and German.

## Consequences

- Plugins may add locales and translate others' messages; incompatible translations are dropped with a build warning instead of breaking a deployment.
- Typed message functions catch missing inputs at compile time.
- The compiler, the runtime resolver and per-locale loading are code the project maintains.
