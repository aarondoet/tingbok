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
import FieldsEditor from "./FieldsEditor.svelte";

useLocale("en");

const root = document.documentElement;
afterEach(() => {
	delete root.dataset.theme;
});

const languages = [
	{ tag: "en", label: "English" },
	{ tag: "pt-BR", label: "Portuguese (Brazil)" },
];
const kinds = [
	{ value: "text", label: "Text" },
	{ value: "enum", label: "Choice" },
];
const fields = [
	{
		key: "room",
		kind: "text",
		required: true,
		label: { en: "Room" },
		options: [],
	},
	{
		key: "tone",
		kind: "enum",
		required: false,
		label: { en: "Tone" },
		options: [{ value: "calm", label: { en: "Calm" } }],
	},
];

/** The key inputs, in the order the rows show them. */
const keys = (container: HTMLElement) =>
	[...container.querySelectorAll<HTMLInputElement>("input[name$='].key']")].map(
		(input) => input.value,
	);

function renderEditor(overrides: Partial<{ fields: typeof fields }> = {}) {
	return render(FieldsEditor, {
		name: "fields",
		legend: "Fields",
		fields: overrides.fields ?? fields,
		languages,
		kinds,
	});
}

describe("FieldsEditor", () => {
	it("names every key, kind, flag, label and option for the form", async () => {
		const { container } = await renderEditor();
		for (const name of [
			"fields[0].key",
			"fields[0].kind",
			"fields[0].required",
			"fields[0].label.en",
			"fields[0].label.pt_BR",
			"fields[1].options[0].value",
			"fields[1].options[0].label.en",
			"fields[1].options[0].label.pt_BR",
		]) {
			expect(container.querySelector(`[name="${name}"]`), name).not.toBeNull();
		}
		expect(keys(container)).toEqual(["room", "tone"]);
	});

	it("shows the options only for a choice field", async () => {
		const screen = await renderEditor();
		await expect
			.element(screen.getByRole("group", { name: "Options" }))
			.toBeVisible();
		await userEvent.selectOptions(
			screen.container.querySelector<HTMLSelectElement>(
				"select[name='fields[1].kind']",
			)!,
			"text",
		);
		await expect
			.element(screen.getByRole("group", { name: "Options" }))
			.not.toBeInTheDocument();
	});

	it("offers the options of a newly chosen choice field", async () => {
		const screen = await renderEditor();
		await userEvent.selectOptions(
			screen.container.querySelector<HTMLSelectElement>(
				"select[name='fields[0].kind']",
			)!,
			"enum",
		);
		await expect
			.element(screen.getByRole("group", { name: "Options" }).first())
			.toBeVisible();
		await userEvent.click(
			screen.getByRole("button", { name: "Add option" }).first().element(),
		);
		expect(
			screen.container.querySelector("[name='fields[0].options[0].value']"),
		).not.toBeNull();
	});

	it("shows the empty state when there are no fields", async () => {
		const screen = await renderEditor({ fields: [] });
		await expect.element(screen.getByText("No fields.")).toBeVisible();
	});

	it("adds an empty field at the end", async () => {
		const screen = await renderEditor();
		await userEvent.click(
			screen.getByRole("button", { name: "Add field" }).element(),
		);
		expect(keys(screen.container)).toEqual(["room", "tone", ""]);
	});

	it("removes a field", async () => {
		const screen = await renderEditor();
		await userEvent.click(
			screen.getByRole("button", { name: "Remove field 1" }).element(),
		);
		expect(keys(screen.container)).toEqual(["tone"]);
	});

	it("moves fields up and down with buttons, keeping their values", async () => {
		const screen = await renderEditor();
		await userEvent.click(
			screen.getByRole("button", { name: "Move field 2 up" }).element(),
		);
		expect(keys(screen.container)).toEqual(["tone", "room"]);
		await userEvent.click(
			screen.getByRole("button", { name: "Move field 1 down" }).element(),
		);
		expect(keys(screen.container)).toEqual(["room", "tone"]);
	});

	it("adds and removes options of a choice field", async () => {
		const screen = await renderEditor();
		await userEvent.click(
			screen.getByRole("button", { name: "Add option" }).element(),
		);
		expect(screen.container.querySelectorAll("[data-option]").length).toBe(2);
		await userEvent.click(
			screen.getByRole("button", { name: "Remove option 1" }).element(),
		);
		expect(screen.container.querySelectorAll("[data-option]").length).toBe(1);
	});

	it("shows the problems of the list", async () => {
		const screen = await render(FieldsEditor, {
			name: "fields",
			legend: "Fields",
			fields,
			languages,
			kinds,
			error: ["Two fields have the same key."],
		});
		await expect
			.element(screen.getByText("Two fields have the same key."))
			.toBeVisible();
	});

	it("is accessible in both themes and keeps its targets large enough in both pointer modes", async () => {
		const screen = await renderEditor();
		await expectNoAxeViolationsInBothThemes(screen.container);
		await forEachPointer(async (mode) => {
			const { height } = screen
				.getByRole("button", { name: "Remove field 1" })
				.element()
				.getBoundingClientRect();
			expect(height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
		});
		await expectNoAxeViolations(screen.container);
	});

	it("names its fields through the form's namer, so a remote form accepts them", async () => {
		const { container } = await render(FieldsEditor, {
			name: "fields",
			legend: "Fields",
			fields,
			languages,
			kinds,
			named: (path: string) => `${path}/form-7`,
		});
		expect(
			container.querySelector("[name='fields[0].key/form-7']"),
		).not.toBeNull();
		expect(
			container.querySelector(
				"[name='fields[1].options[0].label.pt_BR/form-7']",
			),
		).not.toBeNull();
	});
});
