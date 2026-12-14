import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../tests/helpers/pointer.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import "../../app.css";
import RulesEditor from "./RulesEditor.svelte";

useLocale("en");

const root = document.documentElement;
afterEach(() => {
	delete root.dataset.theme;
});

const kinds = [
	{ value: "before-start", label: "Before the start" },
	{ value: "on-create", label: "When created" },
];
const actions = [{ value: "core/lock-agenda", label: "Lock the agenda" }];
const rows = [
	{
		id: "rule-1",
		enabled: true,
		kind: "before-start" as const,
		minutes: 15,
		action: "core/lock-agenda",
		config: {},
	},
	{
		id: "rule-2",
		enabled: false,
		kind: "on-create" as const,
		minutes: 0,
		action: "core/lock-agenda",
		config: {},
	},
];

describe("RulesEditor", () => {
	it("names every field of every rule for the form, row by row", async () => {
		const { container } = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			rows,
			kinds,
			actions,
		});
		expect(
			container.querySelector<HTMLInputElement>("input[name='rules[0].id']")
				?.value,
		).toBe("rule-1");
		expect(
			container.querySelector("select[name='rules[1].kind']"),
		).not.toBeNull();
		expect(
			container.querySelector<HTMLInputElement>(
				"input[name='rules[0].minutes']",
			)?.value,
		).toBe("15");
		expect(
			container.querySelector("select[name='rules[0].action']"),
		).not.toBeNull();
		expect(
			container.querySelector("input[name='rules[1].remove']"),
		).not.toBeNull();
	});

	it("shows the settings of a plugin action under its row", async () => {
		const invitation = "builtin:mail/send-invitation";
		const { container } = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			rows: [
				{
					id: "",
					enabled: true,
					kind: "on-create" as const,
					minutes: 0,
					action: invitation,
					config: {},
				},
			],
			kinds,
			actions: [...actions, { value: invitation, label: "Invitation" }],
			pluginActions: {
				[invitation]: {
					id: invitation,
					plugin: "builtin:mail",
					label: "Invitation",
					fields: [],
					texts: {},
				},
			},
			protocols: [],
		});
		expect(
			container
				.querySelector("input[name='rules[0].config']")
				?.getAttribute("value"),
		).toBe("{}");
	});

	it("shows the empty state when no rule is stored", async () => {
		const screen = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			rows: [],
			kinds,
			actions,
		});
		await expect.element(screen.getByText("No rules yet.")).toBeVisible();
	});

	it("shows the problems of the list", async () => {
		const screen = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			rows,
			kinds,
			actions,
			error: ["Choose when the rule runs."],
		});
		await expect
			.element(screen.getByText("Choose when the rule runs."))
			.toBeVisible();
	});

	it("shows the problems of a row on the field that has them", async () => {
		const screen = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			rows,
			kinds,
			actions,
			rowErrors: (index, field) =>
				index === 1 && field === "minutes"
					? ["Enter whole minutes."]
					: undefined,
		});
		const minutes = screen.container.querySelector<HTMLInputElement>(
			"input[name='rules[1].minutes']",
		);
		expect(minutes?.getAttribute("aria-invalid")).toBe("true");
		await expect
			.element(screen.getByText("Enter whole minutes."))
			.toBeVisible();
		expect(
			screen.container
				.querySelector("input[name='rules[0].minutes']")
				?.getAttribute("aria-invalid"),
		).toBeNull();
	});

	it("adds a rule with the first kind and action, and an empty identifier", async () => {
		const screen = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			rows: [],
			kinds,
			actions,
		});
		await userEvent.click(
			screen.getByRole("button", { name: "Add a rule" }).element(),
		);
		const added = screen.container.querySelector<HTMLInputElement>(
			"input[name='rules[0].id']",
		);
		expect(added?.value).toBe("");
		expect(
			screen.container.querySelector<HTMLInputElement>(
				"input[name='rules[0].minutes']",
			)?.value,
		).toBe("0");
		expect(
			screen.container.querySelector<HTMLInputElement>(
				"input[name='rules[0].enabled']",
			)?.checked,
		).toBe(true);
		await expect
			.element(screen.getByText("No rules yet."))
			.not.toBeInTheDocument();
	});

	it("is accessible in both themes and keeps its targets large enough in both pointer modes", async () => {
		const screen = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			rows,
			kinds,
			actions,
		});
		await expectNoAxeViolationsInBothThemes(screen.container);
		await forEachPointer(async () => {
			const add = screen.getByRole("button", { name: "Add a rule" }).element();
			expect(add.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
		});
	});

	it("names its fields through the form's namer when one is given", async () => {
		const { container } = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			rows: [rows[0]!],
			kinds,
			actions,
			named: (path: string) => `form-${path}`,
		});
		expect(
			container.querySelector("select[name='form-rules[0].kind']"),
		).not.toBeNull();
	});

	it("keeps the kind and the action a user picks", async () => {
		const screen = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			rows: [rows[0]!],
			kinds,
			actions,
		});
		const kind = screen.container.querySelector<HTMLSelectElement>(
			"select[name='rules[0].kind']",
		)!;
		kind.value = "on-create";
		kind.dispatchEvent(new Event("change", { bubbles: true }));
		const action = screen.container.querySelector<HTMLSelectElement>(
			"select[name='rules[0].action']",
		)!;
		action.value = "core/lock-agenda";
		action.dispatchEvent(new Event("change", { bubbles: true }));
		expect(kind.value).toBe("on-create");
		expect(action.value).toBe("core/lock-agenda");
	});

	it("keeps the options when the list of kinds is given again", async () => {
		const screen = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			rows: [rows[0]!],
			kinds,
			actions,
		});
		await screen.rerender({ kinds: [...kinds] });
		const kind = screen.container.querySelector<HTMLSelectElement>(
			"select[name='rules[0].kind']",
		)!;
		expect([...kind.options].map((option) => option.value)).toEqual([
			"before-start",
			"on-create",
		]);
		expect(kind.value).toBe("before-start");
	});

	it("follows a list of kinds that gains and loses an option", async () => {
		const screen = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			rows: [rows[0]!],
			kinds,
			actions,
		});
		const kind = () =>
			screen.container.querySelector<HTMLSelectElement>(
				"select[name='rules[0].kind']",
			)!;
		await screen.rerender({
			kinds: [...kinds, { value: "after-start", label: "After the start" }],
		});
		expect([...kind().options].map((option) => option.value)).toEqual([
			"before-start",
			"on-create",
			"after-start",
		]);
		await screen.rerender({ kinds: [kinds[1]!] });
		expect([...kind().options].map((option) => option.value)).toEqual([
			"on-create",
		]);
	});
});
