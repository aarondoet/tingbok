import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";

import Example from "./P.example.svelte";
import P from "./P.svelte";

const text = (value: string) =>
	createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe("P", () => {
	it("renders a paragraph", async () => {
		const screen = await render(Example);
		expect(screen.container.querySelector("p")!.textContent).toContain(
			"The meeting opened",
		);
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("passes attributes and merges classes", async () => {
		const screen = await render(P, {
			class: "text-base",
			lang: "de",
			children: text("Hallo"),
		});
		const p = screen.container.querySelector("p")!;
		expect(p.lang).toBe("de");
		expect(p.className).toContain("text-base");
		expect(p.className).not.toContain("text-sm");
	});
});
