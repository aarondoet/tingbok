import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { renderSettled as render } from "../../../tests/helpers/render-settled.ts";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../tests/helpers/pointer.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import "../../app.css";
import * as v from "valibot";
import type { PluginId } from "@tingbok/plugin-sdk";
import { settingsFields } from "../../../packages/plugin-sdk/src/runtime/settings-schema.ts";
import type { RuleOption } from "#lib/rules/options.ts";
import { callPluginAction } from "#lib/remote/plugin-actions.remote.ts";
import RulesEditor from "./RulesEditor.svelte";

vi.mock("#lib/remote/plugin-actions.remote.ts", () => ({
	callPluginAction: vi.fn(),
}));
const call = vi.mocked(callPluginAction);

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
		kind: "before-start",
		triggerConfig: {},
		minutes: 15,
		action: "core/lock-agenda",
		config: {},
	},
	{
		id: "rule-2",
		enabled: false,
		kind: "on-create",
		triggerConfig: {},
		minutes: 0,
		action: "core/lock-agenda",
		config: {},
	},
];

const languages = [
	{ tag: "de", label: "German" },
	{ tag: "en", label: "English" },
];

/** The option of a plugin's trigger or action with one text field, `note`. */
const option = (
	plugin: PluginId,
	value: string,
	label: string,
	inactive = false,
): RuleOption => ({
	value,
	label: inactive ? `${label} (inactive)` : label,
	part: {
		id: value,
		plugin,
		label,
		inactive,
		preview: "previewNote",
		fields: settingsFields(
			v.object({ note: v.pipe(v.optional(v.string(), ""), v.title("note")) }),
		),
		texts: { note: `Note of ${label}` },
	},
});
const invite = option(
	"builtin:mail",
	"builtin:mail/send-invitation",
	"Invitation",
);
const quorum = option(
	"example:quorum",
	"example:quorum/reached",
	"Quorum reached",
);

describe("RulesEditor", () => {
	it("names every field of every rule for the form, row by row", async () => {
		const { container } = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			typeId: "t-1",
			languages,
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
		const { container } = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			typeId: "t-1",
			languages,
			rows: [
				{
					id: "",
					enabled: true,
					kind: "on-create",
					triggerConfig: {},
					minutes: 0,
					action: invite.value,
					config: {},
				},
			],
			kinds,
			actions: [...actions, invite],
			protocols: [],
		});
		expect(
			container
				.querySelector("input[name='rules[0].config']")
				?.getAttribute("value"),
		).toBe("{}");
	});

	it("previews an action with the plugin that declares it", async () => {
		call.mockResolvedValueOnce({ text: "Welcome" });
		const screen = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			typeId: "t-1",
			languages,
			rows: [
				{ ...rows[0]!, action: invite.value, config: { note: "Welcome" } },
			],
			kinds,
			actions: [...actions, invite],
			protocols: [{ id: "p-1", slug: "2027-03-28-board" }],
		});
		await screen.getByRole("button", { name: "Preview" }).click();
		await expect.poll(() => call.mock.calls).toHaveLength(1);
		expect(call.mock.calls[0]![0]).toMatchObject({
			plugin: "builtin:mail",
			name: "previewNote",
			input: {
				typeId: "t-1",
				protocolId: "p-1",
				config: { note: "Welcome" },
			},
		});
	});

	it("shows the settings of a plugin's trigger, and drops them with the trigger", async () => {
		const { value } = quorum;
		const screen = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			typeId: "t-1",
			languages,
			rows: [{ ...rows[0]!, kind: value, triggerConfig: { note: "Five" } }],
			kinds: [...kinds, quorum],
			actions,
		});
		const config = () =>
			screen.container.querySelector<HTMLInputElement>(
				"input[name='rules[0].triggerConfig']",
			)?.value;
		await expect
			.element(screen.getByLabelText("Note of Quorum reached"))
			.toHaveValue("Five");
		await screen.getByLabelText("Note of Quorum reached").fill("Six");
		await expect.poll(config).toBe('{"note":"Six"}');
		await expectNoAxeViolationsInBothThemes(screen.container);
		const kind = screen.getByLabelText(/^When it runs/);
		await kind.selectOptions("on-create");
		await expect.poll(config).toBeUndefined();
		await kind.selectOptions(value);
		await expect.poll(config).toBe("{}");
	});

	it("shows no settings for a plugin's trigger that has none", async () => {
		const { container } = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			typeId: "t-1",
			languages,
			rows: [{ ...rows[0]!, kind: quorum.value }],
			kinds: [
				...kinds,
				{ ...quorum, part: { ...quorum.part!, fields: [], texts: {} } },
			],
			actions,
		});
		expect(
			container.querySelector("input[name='rules[0].triggerConfig']"),
		).toBeNull();
	});

	it("drops the settings of an action when another one is chosen", async () => {
		const notice = option("builtin:mail", "builtin:mail/notice", "Notice");
		const screen = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			typeId: "t-1",
			languages,
			rows: [
				{ ...rows[0]!, action: invite.value, config: { note: "Welcome" } },
			],
			kinds,
			actions: [...actions, invite, notice],
		});
		await screen.getByLabelText(/^Action/).selectOptions(notice.value);
		await expect
			.poll(
				() =>
					screen.container.querySelector<HTMLInputElement>(
						"input[name='rules[0].config']",
					)?.value,
			)
			.toBe("{}");
	});

	it.each([
		{
			part: "trigger",
			kind: option("example:quorum", quorum.value, "Quorum reached", true),
			action: actions[0]!,
		},
		{
			part: "action",
			kind: kinds[0]!,
			action: option("builtin:mail", invite.value, "Invitation", true),
		},
	])(
		"keeps the $part of a plugin that is off, with its settings, and says that the rule waits",
		async ({ kind, action }) => {
			const screen = await render(RulesEditor, {
				name: "rules",
				legend: "Rules of this type",
				typeId: "t-1",
				languages,
				rows: [
					{
						...rows[0]!,
						kind: kind.value,
						triggerConfig: { note: "kept" },
						action: action.value,
						config: { note: "kept" },
					},
				],
				kinds: [kind],
				actions: [action],
			});
			await expect.element(screen.getByText(/^This rule waits:/)).toBeVisible();
			await expect
				.element(screen.getByLabelText(/^Note of/))
				.toHaveValue("kept");
			await expect
				.element(screen.getByLabelText(/^When it runs/))
				.toHaveValue(kind.value);
			await expect
				.element(screen.getByLabelText(/^Action/))
				.toHaveValue(action.value);
			// Nothing of a plugin that is off can be previewed.
			await expect
				.element(screen.getByRole("button", { name: "Preview" }))
				.not.toBeInTheDocument();
			await expectNoAxeViolationsInBothThemes(screen.container);

			// Its settings can still be changed, for when the plugin runs again.
			await screen.getByLabelText(/^Note of/).fill("changed");
			await expect
				.poll(() =>
					[
						...screen.container.querySelectorAll<HTMLInputElement>(
							"input[type=hidden]",
						),
					].map((input) => input.value),
				)
				.toContain(JSON.stringify({ note: "changed" }));
		},
	);

	it.each(["kinds", "actions"])(
		"says that a rule does not run when no plugin has what it names (%s)",
		async (list) => {
			const gone = {
				value: "gone:plugin/part",
				label: "gone:plugin/part (inactive)",
				unknown: true,
			};
			const lists = { kinds, actions, [list]: [gone] };
			const screen = await render(RulesEditor, {
				name: "rules",
				legend: "Rules of this type",
				typeId: "t-1",
				languages,
				rows: [
					{
						...rows[0]!,
						kind: lists.kinds[0]!.value,
						action: lists.actions[0]!.value,
					},
				],
				...lists,
			});
			await expect
				.element(screen.getByText(/^This rule does not run:/))
				.toBeVisible();
		},
	);

	it("shows the empty state when no rule is stored", async () => {
		const screen = await render(RulesEditor, {
			name: "rules",
			legend: "Rules of this type",
			typeId: "t-1",
			languages,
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
			typeId: "t-1",
			languages,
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
			typeId: "t-1",
			languages,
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
			typeId: "t-1",
			languages,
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
			typeId: "t-1",
			languages,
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
			typeId: "t-1",
			languages,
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
			typeId: "t-1",
			languages,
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
			typeId: "t-1",
			languages,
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
			typeId: "t-1",
			languages,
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
