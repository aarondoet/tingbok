import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import Harness from "../../../../tests/fixtures/ui/DataTableHarness.svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import Example from "./DataTable.example.svelte";
import DataTable from "./DataTable.svelte";

useLocale("en");

const people = [
	{ id: "a", name: "Ada" },
	{ id: "b", name: "Bob" },
	{ id: "c", name: "Cy" },
];

describe("DataTable", () => {
	it("renders the rows with row headers, named by its caption, accessible in both themes", async () => {
		const screen = await render(Example);
		const table = screen.getByRole("table", { name: "Protocols" });
		await expect.element(table).toBeVisible();
		await expect
			.element(table.getByRole("rowheader", { name: "Board meeting" }))
			.toBeVisible();
		await expect
			.element(table.getByRole("cell", { name: "12" }))
			.toHaveClass("text-end");
		await expect
			.element(screen.getByRole("region", { name: "Protocols" }))
			.toHaveAttribute("tabindex", "0");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("links sortable headers to the next sort and marks the sorted column", async () => {
		const screen = await render(Example);
		const table = screen.getByRole("table", { name: "Protocols" });
		const date = table.getByRole("columnheader", { name: "Date" });
		await expect.element(date).toHaveAttribute("aria-sort", "descending");
		await expect
			.element(date.getByRole("link"))
			.toHaveAttribute("href", "?sort=date&dir=ascending");
		const title = table.getByRole("columnheader", { name: "Title" });
		expect(title.element().hasAttribute("aria-sort")).toBe(false);
		await expect
			.element(title.getByRole("link"))
			.toHaveAttribute("href", "?sort=title&dir=ascending");
		const items = table.getByRole("columnheader", { name: "Items" });
		expect(items.element().querySelector("a")).toBeNull();
	});

	it("links an ascending column to descending, and sortable columns without links to nothing", async () => {
		const cell = createRawSnippet((row: () => { name: string }) => ({
			render: () => `<span>${row().name}</span>`,
		}));
		const screen = await render(DataTable<{ id: string; name: string }>, {
			caption: "People",
			columns: [{ id: "name", header: "Name", cell, sortable: true }],
			rows: people,
			key: (row) => row.id,
			sort: { column: "name", direction: "ascending" },
			sortHref: (column, direction) => `?${column}=${direction}`,
			class: "mt-1",
		});
		const header = screen.getByRole("columnheader", { name: "Name" });
		await expect.element(header).toHaveAttribute("aria-sort", "ascending");
		await expect
			.element(header.getByRole("link"))
			.toHaveAttribute("href", "?name=descending");
		expect(screen.container.firstElementChild?.className).toContain("mt-1");
		const plain = await render(DataTable<{ id: string; name: string }>, {
			caption: "Plain",
			columns: [{ id: "name", header: "Name", cell, sortable: true }],
			rows: people,
			key: (row) => row.id,
		});
		expect(plain.container.querySelector("th a")).toBeNull();
		const empty = await render(DataTable<{ id: string; name: string }>, {
			caption: "Nobody",
			columns: [{ id: "name", header: "Name", cell }],
			rows: [],
			key: (row) => row.id,
			empty: createRawSnippet(() => ({ render: () => "<p>Nobody here</p>" })),
		});
		expect(empty.container.querySelector("td")?.getAttribute("colspan")).toBe(
			"1",
		);
	});

	it("selects rows with their checkboxes and sends them with the form", async () => {
		const screen = await render(Harness, { rows: people });
		const output = screen.container.querySelector("output")!;
		const all = screen.getByRole("checkbox", { name: "Select all rows" });
		await expect.element(all).toBeVisible();
		await screen.getByRole("checkbox", { name: "Select Bob" }).click();
		expect(output.textContent).toBe("b");
		expect(all.element()).toHaveProperty("indeterminate", true);
		await expect
			.element(screen.getByRole("row", { name: /Bob/ }))
			.toHaveClass("bg-primary-50");
		const form = screen.container.querySelector("form")!;
		expect(new FormData(form).getAll("person")).toEqual(["b"]);
		await all.click();
		expect(output.textContent).toBe("b,a,c");
		expect(new FormData(form).getAll("person")).toEqual(["a", "b", "c"]);
		await all.click();
		expect(output.textContent).toBe("");
		await screen.getByRole("checkbox", { name: "Select Ada" }).click();
		await screen.getByRole("checkbox", { name: "Select Ada" }).click();
		expect(output.textContent).toBe("");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("works with the keyboard: the scroll region, then the checkboxes", async () => {
		const screen = await render(Harness, { rows: people });
		await userEvent.tab();
		expect(document.activeElement?.getAttribute("role")).toBe("region");
		await userEvent.tab();
		await userEvent.tab();
		expect(document.activeElement?.getAttribute("aria-label")).toBe(
			"Select Ada",
		);
		await userEvent.keyboard(" ");
		expect(screen.container.querySelector("output")?.textContent).toBe("a");
	});

	it("shows the empty state and disables select-all without rows", async () => {
		const screen = await render(Example);
		const archived = screen.getByRole("table", { name: "Archived protocols" });
		await expect
			.element(archived.getByRole("heading", { name: "No archived protocols" }))
			.toBeVisible();
		expect(archived.element().querySelector("input")).toHaveProperty(
			"disabled",
			true,
		);
		const empty = await render(Harness, { rows: [] });
		expect(
			empty.container.querySelector<HTMLInputElement>(
				'input[aria-label="Select all rows"]',
			)?.disabled,
		).toBe(true);
	});

	it("meets the target size for mouse and touch", async () => {
		const screen = await render(Example);
		const link = screen.getByRole("link", { name: "Title" }).element();
		const box = screen
			.getByRole("checkbox", { name: "Select Board meeting" })
			.element()
			.closest("label")!;
		await forEachPointer(async (mode) => {
			const min = mode === "coarse" ? 44 : 24;
			expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(min);
			expect(box.getBoundingClientRect().height).toBeGreaterThanOrEqual(min);
			expect(box.getBoundingClientRect().width).toBeGreaterThanOrEqual(min);
		});
	});
});
