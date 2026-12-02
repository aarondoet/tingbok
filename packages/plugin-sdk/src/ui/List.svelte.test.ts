import { type Component, createRawSnippet, type Snippet } from "svelte";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";

import Example from "./List.example.svelte";
import Li from "./Li.svelte";
import Ol from "./Ol.svelte";
import Ul from "./Ul.svelte";

const text = (value: string) =>
	createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

type Part = Component<{ class: string; title: string; children: Snippet }>;

describe("Ul, Ol and Li", () => {
	it("render bulleted and numbered lists", async () => {
		const screen = await render(Example);
		const [bulleted, numbered] = screen.getByRole("list").elements();
		expect(bulleted!.tagName).toBe("UL");
		expect(numbered!.tagName).toBe("OL");
		expect(bulleted!.querySelectorAll("li")).toHaveLength(2);
		expect(numbered!.querySelectorAll("li")).toHaveLength(3);
		expect(getComputedStyle(numbered!).listStyleType).toBe("decimal");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("pass attributes and merge classes", async () => {
		for (const [Component, tag] of [
			[Ul as unknown as Part, "UL"],
			[Ol as unknown as Part, "OL"],
			[Li as unknown as Part, "LI"],
		] as [Part, string][]) {
			const screen = await render(Component, {
				class: "ps-8",
				title: "list",
				children: text("x"),
			});
			const element = screen.container.querySelector("[title=list]")!;
			expect(element.tagName).toBe(tag);
			expect(element.className).toContain("ps-8");
			screen.unmount();
		}
	});
});
