import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import {
	expectNoAxeViolations,
	expectNoAxeViolationsInBothThemes,
} from "../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../tests/helpers/pointer.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import "../../app.css";
import AgendaEditor from "./AgendaEditor.svelte";

useLocale("en");

const root = document.documentElement;
afterEach(() => {
	delete root.dataset.theme;
});

const items = [
	{ title: "Welcome", content: "" },
	{ title: "Minutes", content: "Read them" },
];

/** The title inputs, in the order the rows show them. */
const titles = (container: HTMLElement) =>
	[
		...container.querySelectorAll<HTMLInputElement>("input[name$='.title']"),
	].map((input) => input.value);

describe("AgendaEditor", () => {
	it("names every title and text for the form, row by row", async () => {
		const { container } = await render(AgendaEditor, {
			name: "agendaStart",
			legend: "Before the protocol",
			items,
		});
		expect(
			container.querySelector("[name='agendaStart[0].title']"),
		).not.toBeNull();
		expect(
			container.querySelector("textarea[name='agendaStart[1].content']"),
		).not.toBeNull();
		expect(titles(container)).toEqual(["Welcome", "Minutes"]);
	});

	it("shows the empty state when there are no items", async () => {
		const screen = await render(AgendaEditor, {
			name: "agendaEnd",
			legend: "After the protocol",
			items: [],
		});
		await expect.element(screen.getByText("No items.")).toBeVisible();
	});

	it("shows the problems of the list", async () => {
		const screen = await render(AgendaEditor, {
			name: "agendaStart",
			legend: "Before the protocol",
			items,
			error: ["A title is required."],
		});
		await expect
			.element(screen.getByText("A title is required."))
			.toBeVisible();
	});

	it("adds an empty item at the end", async () => {
		const screen = await render(AgendaEditor, {
			name: "agendaStart",
			legend: "Before the protocol",
			items,
		});
		await userEvent.click(
			screen.getByRole("button", { name: "Add item" }).element(),
		);
		expect(titles(screen.container)).toEqual(["Welcome", "Minutes", ""]);
		expect(
			screen.container.querySelector("[name='agendaStart[2].title']"),
		).not.toBeNull();
	});

	it("removes an item and renumbers the rest", async () => {
		const screen = await render(AgendaEditor, {
			name: "agendaStart",
			legend: "Before the protocol",
			items,
		});
		await userEvent.click(
			screen.getByRole("button", { name: "Remove item 1" }).element(),
		);
		expect(titles(screen.container)).toEqual(["Minutes"]);
		await expect
			.element(screen.getByRole("button", { name: "Remove item 1" }))
			.toBeVisible();
	});

	it("moves items up and down from the keyboard, keeping their text", async () => {
		const screen = await render(AgendaEditor, {
			name: "agendaStart",
			legend: "Before the protocol",
			items,
		});
		const up = screen.getByRole("button", { name: "Move item 2 up" });
		const down = screen.getByRole("button", { name: "Move item 1 down" });
		await expect.element(up).toBeEnabled();
		await userEvent.click(up.element());
		expect(titles(screen.container)).toEqual(["Minutes", "Welcome"]);
		await expect
			.element(screen.getByRole("button", { name: "Move item 2 up" }))
			.toBeEnabled();
		await userEvent.click(down.element());
		expect(titles(screen.container)).toEqual(["Welcome", "Minutes"]);
	});

	it("disables moving the first item up and the last item down", async () => {
		const screen = await render(AgendaEditor, {
			name: "agendaStart",
			legend: "Before the protocol",
			items,
		});
		await expect
			.element(screen.getByRole("button", { name: "Move item 1 up" }))
			.toBeDisabled();
		await expect
			.element(screen.getByRole("button", { name: "Move item 2 down" }))
			.toBeDisabled();
	});

	it("is accessible in both themes and keeps its targets large enough in both pointer modes", async () => {
		const screen = await render(AgendaEditor, {
			name: "agendaStart",
			legend: "Before the protocol",
			items,
		});
		await expectNoAxeViolationsInBothThemes(screen.container);
		await forEachPointer(async (mode) => {
			const button = screen
				.getByRole("button", { name: "Remove item 1" })
				.element();
			const { height } = button.getBoundingClientRect();
			expect(height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
		});
		await expectNoAxeViolations(screen.container);
	});

	it("names its fields through the form's namer, so a remote form accepts them", async () => {
		const { container } = await render(AgendaEditor, {
			name: "agendaStart",
			legend: "Before the protocol",
			items,
			named: (path: string) => `${path}/form-7`,
		});
		expect(
			container.querySelector("[name='agendaStart[0].title/form-7']"),
		).not.toBeNull();
		expect(
			container.querySelector("[name='agendaStart[1].content/form-7']"),
		).not.toBeNull();
	});
});
