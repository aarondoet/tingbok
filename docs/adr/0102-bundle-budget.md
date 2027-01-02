# ADR 0102: Bundle budget and components on demand

- Status: accepted
- Date: 2027-01-02

## Context

A page without an editor may load at most 150 kB (gzip) of JavaScript before it is interactive. It loaded about 430 kB, and about 60 kB of message texts on top. Most of it came from the plugins: their client entries run on every page, and each entry imported all of its components. Every page also got the plugins' manifests with their validation schemas, the YAML parser and the texts of all plugins.

## Decision

**A plugin says that a component loads on demand** (owner decision): `lazy(() => import("./Page.svelte"))`, from `@tingbok/plugin-sdk/client`, gives a component that can be registered wherever one goes. It is additive: a component that is imported directly works as before. All built-in and official plugins use `lazy`. The server renders such a component as any other, so nothing changes without JavaScript.

**The budget counts code and message texts** (owner decision): everything a page imports before it is interactive, and the texts of the locale with the larger files, which is German today. Plugin components on demand are listed with their sizes and have no limit, because which of them a page shows depends on the installation.

**The check is calculated from the build**, so it gives the same result every time. `npm run size` builds the app and runs `size-limit` with one check for each page, which `scripts/bundle-budget.ts` makes from SvelteKit's own list of a page's files. It always uses a build without test-only routes: their component gallery changes how code is split into files and adds 6 to 10 kB to a page.

**The protocol page with the editors has no limit**, but the check fails when any page loads the editors before it is interactive.

What else left the pages:

- The manifests load with the editors, which need the block types. Other pages get a summary made at build time (id, version, dependencies, slots and components).
- A plugin's `i18n.gen.js` is replaced at build time by the single messages that a module uses, as it was already done for the app's own messages.
- Long parts of settings pages (rules, fields, agenda, settings of plugins) use `lazy` too.

Alternatives that were rejected by the owner:

- *Rewriting the imports of every `client.ts` in the build*: plugins would benefit without a change, but what runs would differ from what the author wrote.
- *Only slimming the app's own code*: the budget would be missed.
- *Counting the components a page shows*, or *only the code*: the first needs a browser and a fixed set of plugins, the second hides files that the page waits for.

## Consequences

- Sign-in loads 128 kB. The largest page is the settings of a meeting type with 148 kB, so a new part there has to load on demand.
- A component that a page shows at once arrives one request later than before. The server has rendered it already, so people see it, but it reacts a moment later.
- Plugins of others gain nothing until they use `lazy`, and their direct imports count on every page.
- A component test that renders something with `lazy` inside has to wait for it.
