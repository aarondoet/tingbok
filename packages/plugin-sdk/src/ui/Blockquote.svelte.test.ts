import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";

import Example from "./Blockquote.example.svelte";
import Blockquote from "./Blockquote.svelte";

const text = (value: string) =>
	createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe("Blockquote", () => {
	it("renders a blockquote element", async () => {
		const screen = await render(Example);
		expect(screen.container.querySelector("blockquote")!.textContent).toContain(
			"The board recommends",
		);
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("passes attributes and merges classes", async () => {
		const screen = await render(Blockquote, {
			class: "mt-2",
			title: "t",
			children: text("x"),
		});
		const element = screen.container.querySelector("[title=t]")!;
		expect(element.tagName).toBe("BLOCKQUOTE");
		expect(element.className).toContain("mt-2");
	});
});
