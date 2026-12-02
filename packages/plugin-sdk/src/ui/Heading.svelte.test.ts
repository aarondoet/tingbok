import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";

import Example from "./Heading.example.svelte";
import Heading from "./Heading.svelte";

const text = (value: string) =>
	createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe("Heading", () => {
	it("renders h1 to h6 by level, each smaller than the one before", async () => {
		const screen = await render(Example);
		const sizes: number[] = [];
		for (const level of [1, 2, 3, 4, 5, 6]) {
			const heading = screen.getByRole("heading", { level });
			await expect.element(heading).toHaveTextContent(`Heading level ${level}`);
			expect(heading.element().tagName).toBe(`H${level}`);
			sizes.push(
				Number.parseFloat(getComputedStyle(heading.element()).fontSize),
			);
		}
		expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("passes attributes and merges classes", async () => {
		const screen = await render(Heading, {
			level: 2,
			id: "budget",
			class: "text-3xl",
			children: text("Budget"),
		});
		const heading = screen.getByRole("heading", { level: 2 }).element();
		expect(heading.id).toBe("budget");
		expect(heading.className).toContain("text-3xl");
		expect(heading.className).not.toContain("text-xl");
	});
});
