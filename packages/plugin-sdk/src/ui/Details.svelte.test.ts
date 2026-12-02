import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";

import { userEvent } from "vitest/browser";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import Example from "./Details.example.svelte";
import Details from "./Details.svelte";

const text = (value: string) =>
	createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe("Details", () => {
	it("shows the summary and opens with the keyboard", async () => {
		const screen = await render(Example);
		const [closed, open] = screen.container.querySelectorAll("details");
		expect(closed!.open).toBe(false);
		expect(open!.open).toBe(true);
		await userEvent.tab();
		expect(document.activeElement).toBe(closed!.querySelector("summary"));
		await userEvent.keyboard("{Enter}");
		expect(closed!.open).toBe(true);
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("has a compact summary for the mouse and a large one for touch", async () => {
		const screen = await render(Example);
		const summary = screen.container.querySelector("summary")!;
		await forEachPointer(async (mode) => {
			const { height } = summary.getBoundingClientRect();
			expect(height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
			if (mode === "fine") expect(height).toBeLessThan(44);
		});
	});

	it("passes attributes and merges classes", async () => {
		const screen = await render(Details, {
			class: "mt-2",
			name: "group",
			summary: text("More"),
			children: text("Content"),
		});
		const details = screen.container.querySelector("details")!;
		expect(details.name).toBe("group");
		expect(details.className).toContain("mt-2");
	});
});
