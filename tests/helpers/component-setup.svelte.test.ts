import { afterEach, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { P } from "@tingbok/plugin-sdk/ui";
import { createRawSnippet } from "svelte";

/** What is still mounted when a test file's own afterEach runs. */
const left: (Element | null)[] = [];
afterEach(() => {
	left.push(document.querySelector("[data-left]"));
});

it("mounts a component", async () => {
	const children = createRawSnippet(() => ({
		render: () => "<span data-left>Here</span>",
	}));
	const screen = await render(P, { props: { children } });
	await expect.element(screen.getByText("Here")).toBeVisible();
});

it("has unmounted it before the file's own afterEach ran", () => {
	expect(left).toEqual([null]);
});
