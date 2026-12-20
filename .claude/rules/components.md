---
paths:
  - "src/lib/components/**"
  - "packages/plugin-sdk/src/ui/**"
---

# Components

- **Where:** core components (styled HTML primitives, controls, overlays, layout, feedback) live in the plugin SDK, `packages/plugin-sdk/src/ui`, so core and plugins use the same components. Host-only shell UI lives in `src/lib/components`.
- **Compact, not cramped.** Small paddings and margins and dense layouts, but with enough room to read comfortably (controls are 28 px high by default, `min-h-control`). No decorative whitespace; a component never adds padding its content does not need. Page content is at most 72rem wide (the app shell does this).
- **Touch sizing only through `pointer-coarse:`.** Where a control must be larger for touch, add Tailwind `pointer-coarse:` classes (`pointer-coarse:min-h-11 pointer-coarse:px-3`). Never enlarge globally. The default exceeds the 24×24 CSS px minimum target size; with a coarse pointer, targets reach 44×44. Component tests run both pointer modes (`forEachPointer` from `tests/helpers/pointer.ts`) and assert target sizes. A link that is not part of a sentence is an `A` with `standalone`.
- **Variants** use `tv()` from `tailwind-variants`. Define only variants that are used; add one when a feature needs it, with a component test. Merge `class` props with the built-in `cn`/`twMerge`, never `tailwind-merge`.
- **No hard-coded text.** Every visible string, `aria-label` and `title` comes from messages. Components that need text take it as props or use their own messages.
- **Accessible names are required by the types** (an `IconButton` without a label does not compile). Overlays trap and restore focus. Toasts and live status use `aria-live`. Respect reduced motion.
- **Critical actions use `ConfirmDialog`.** Deleting anything, unpublishing, restoring a history version, purging plugin data, disabling a plugin, revoking tokens and similar actions ask first. The dialog names the object and the consequence; the confirm button carries the verb ("Delete protocol"), never "OK"; Cancel has focus by default; destructive confirmations use the danger style; the highest-impact actions also require typing the object's name. Attach it with the `confirmation` snippet of `Form` (from `@aarondoet/svelte-enhanced-form`, re-exported by the SDK) around a remote form, or with `requestConfirmation(snippet, data)` without one; `Confirmations` in the root layout renders it. Without JavaScript the form is sent unconfirmed, so the server never relies on the dialog.
- **Without JavaScript:** a component used on a page that must work without JavaScript renders real links and forms (see `no-js.md`).
- **Tests:** every component has a `*.svelte.test.ts` (Vitest browser mode, `vitest-browser-svelte`) covering rendering, each variant, keyboard use, focus, events, both pointer modes and an axe check (`expectNoAxeViolations` from `tests/helpers/axe.ts`) in light and dark.
