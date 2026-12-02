import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";

import Example from "./Kbd.example.svelte";
import Kbd from "./Kbd.svelte";

const text = (value: string) =>
	createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe("Kbd", () => {
	it("renders a kbd element", async () => {
		const screen = await render(Example);
		expect(screen.container.querySelector("kbd")!.textContent).toContain(
			"Ctrl",
		);
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("passes attributes and merges classes", async () => {
		const screen = await render(Kbd, {
			class: "mt-2",
			title: "t",
			children: text("x"),
		});
		const element = screen.container.querySelector("[title=t]")!;
		expect(element.tagName).toBe("KBD");
		expect(element.className).toContain("mt-2");
	});
});
