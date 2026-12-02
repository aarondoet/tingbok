---
name: add-component
description: Add or extend a UI component (SDK core component or host shell component) with variants, messages, both pointer modes and an accessibility-checked component test.
---

# Add a component

Read `.claude/rules/components.md`, `a11y.md` and `no-js.md` first.

1. **Place it.** Shared components (primitives, controls, overlays, layout, feedback) go in `packages/plugin-sdk/src/ui/` and are exported from the SDK's `ui` entry. Host-only shell parts go in `src/lib/components/`.
2. **Write it** with Svelte 5 runes. Variants with `tv()` (only the ones in use); compact spacing; touch sizing only through `pointer-coarse:`.

   ```svelte
   <script lang="ts">
   	import type { Snippet } from "svelte";
   	import type { HTMLButtonAttributes } from "svelte/elements";
   	import { tv, type VariantProps } from "tailwind-variants";

   	const button = tv({
   		base: "inline-flex min-h-6 items-center gap-1 rounded px-2 text-sm focus-visible:ring-2 pointer-coarse:min-h-11 pointer-coarse:px-3",
   		variants: {
   			color: {
   				primary: "bg-primary-600 text-white hover:bg-primary-700",
   				danger: "bg-danger-600 text-white hover:bg-danger-700",
   			},
   		},
   		defaultVariants: { color: "primary" },
   	});

   	type Props = HTMLButtonAttributes &
   		VariantProps<typeof button> & { children: Snippet };
   	let { color, class: className, children, ...rest }: Props = $props();
   </script>

   <button class={button({ color, class: className })} {...rest}>
   	{@render children()}
   </button>
   ```

   No text in the component itself: labels come in as props or snippets from messages.
3. **Test it** in `<Name>.svelte.test.ts` next to it:

   ```ts
   import { expect, it } from "vitest";
   import { render } from "vitest-browser-svelte";
   import { createRawSnippet } from "svelte";
   import { expectNoAxeViolations } from "../../../tests/helpers/axe.ts";
   import { forEachPointer } from "../../../tests/helpers/pointer.ts";
   import Button from "./Button.svelte";

   const label = createRawSnippet(() => ({ render: () => "<span>Save</span>" }));

   it("meets the target size for mouse and touch", async () => {
   	const screen = await render(Button, { children: label });
   	await forEachPointer(async (mode) => {
   		const box = screen.getByRole("button").element().getBoundingClientRect();
   		expect(box.height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
   	});
   	await expectNoAxeViolations(screen.container);
   });
   ```

   Cover every variant, keyboard use (`userEvent` from `vitest/browser`), focus handling, emitted events, light and dark.

   **Coverage is merged across two builds of the component.** The browser tests cover the client build and a server-render test (`<Name>.test.ts` with `render` from `svelte/server`) covers the server build; CI adds them up per source position. So:
   - give every component a server-render test as well (it also proves the output without JavaScript);
   - declare event handlers in `<script>` (`onclick={save}`), not as inline arrows in the markup, which the two builds count as different functions;
   - prefer attributes such as `hidden={!mounted}` over `{#if}` blocks whose branches only one build can take.
   - Svelte adds `?? ""` to an expression inside an attribute string (`class="a {b}"`, `id="{x}-label"`) and to text that shares a text node with other text (`{label} ` before a component), and that empty branch is never taken. Write such attributes as one expression (`` id={`${x}-label`} ``, a class string built in `<script>`) and wrap such text in its own element (`<span>{label}</span>`).

   Components with built-in texts import core messages (`import close from "virtual:i18n/m/ui_close"`); their tests call `useLocale("en")` from `tests/helpers/i18n.ts` so the messages resolve. Test-only wrapper components (to bind a prop or put a control in a form) go in `tests/fixtures/ui/`, not into the SDK. Controls inside a `Field` take its id, description and invalid/required state through `getFieldControl()` (`field.ts`).
4. **Gallery:** add `<Name>.example.svelte` beside the component, showing every variant (demo text is allowed in `*.example.svelte` and in test fixtures only), render it in the browser test, and add it to the server-render test (`examples.test.ts` in the SDK's `ui` folder, or in `src/lib/components` for a shell component). The dev-only gallery at `/dev/components` lists the examples by itself; its e2e test runs axe on all of them together, so an example must not repeat a landmark name another example uses. Create the new example's screenshot baseline with `npm run test:visual -- --update-snapshots` (and refresh the baselines of examples your change alters), look at the images and commit them.
5. If it performs a critical action, wire it through `ConfirmDialog`.
6. Run `npm run verify`.
