import { type Component, createRawSnippet, type Snippet } from "svelte";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";

import Example from "./Table.example.svelte";
import Table from "./Table.svelte";
import TableBody from "./TableBody.svelte";
import TableCaption from "./TableCaption.svelte";
import TableCell from "./TableCell.svelte";
import TableHead from "./TableHead.svelte";
import TableHeaderCell from "./TableHeaderCell.svelte";
import TableRow from "./TableRow.svelte";

const text = (value: string) =>
	createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

type Part = Component<{ class: string; title: string; children: Snippet }>;

describe("Table", () => {
	it("renders a captioned table with column and row headers", async () => {
		const screen = await render(Example);
		await expect
			.element(screen.getByRole("table", { name: "Votes on the budget" }))
			.toBeVisible();
		const headers = screen.getByRole("columnheader").elements();
		expect(
			headers.map((h) => [h.textContent?.trim(), h.getAttribute("scope")]),
		).toEqual([
			["Option", "col"],
			["Votes", "col"],
		]);
		await expect
			.element(screen.getByRole("rowheader", { name: "Yes" }))
			.toHaveAttribute("scope", "row");
		await expect.element(screen.getByRole("cell", { name: "9" })).toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("each part passes attributes and merges classes", async () => {
		for (const [Component, tag] of [
			[Table as unknown as Part, "TABLE"],
			[TableCaption as unknown as Part, "CAPTION"],
			[TableHead as unknown as Part, "THEAD"],
			[TableBody as unknown as Part, "TBODY"],
			[TableRow as unknown as Part, "TR"],
			[TableHeaderCell as unknown as Part, "TH"],
			[TableCell as unknown as Part, "TD"],
		] as [Part, string][]) {
			const screen = await render(Component, {
				class: "text-lg",
				title: "part",
				children: text("x"),
			});
			const element = screen.container.querySelector("[title=part]")!;
			expect(element.tagName).toBe(tag);
			expect(element.className).toContain("text-lg");
			screen.unmount();
		}
	});
});
