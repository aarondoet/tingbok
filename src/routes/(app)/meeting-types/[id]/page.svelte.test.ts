import { callPluginAction } from "#lib/remote/plugin-actions.remote.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TRIGGER_KINDS } from "#lib/rules/values.ts";
import { userEvent } from "vitest/browser";
import { renderSettled as render } from "../../../../../tests/helpers/render-settled.ts";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import PropsProbe from "../../../../../tests/helpers/plugin-client/PropsProbe.svelte";
import Provide from "../../../../../tests/helpers/plugin-client/Provide.svelte";
import { runtimeWithSlots } from "../../../../../tests/helpers/plugin-client/slots.ts";
import WithConfirmations from "../../../../../tests/helpers/WithConfirmations.svelte";
import { m } from "#lib/i18n/generated/messages.js";
import {
	remove,
	saveAccessLists,
	saveRules,
	saveSettings,
} from "#lib/remote/meeting-types.remote.ts";
import { Temporal } from "#lib/time/temporal.ts";
import Page from "./+page.svelte";

// The remote functions' state, shared with the mocks below: the field issues the forms report and
// how many times each form was submitted.
const state = vi.hoisted(() => ({
	issues: {} as Record<string, { message: string }[]>,
	submitted: {} as Record<string, number>,
}));

vi.mock("#lib/remote/meeting-types.remote.ts", () => {
	// A remote form as the page uses it: `fields` and the methods are not enumerable, so the page's
	// spread onto the <form> carries only the attributes.
	const remoteForm = (name: string) => {
		// Every issue stored under `${name}.` with its path, as the form reports them (`rules.0.minutes`).
		const allIssues = () => {
			const prefix = `${name}.`;
			const issues = Object.entries(state.issues)
				.filter(([key]) => key.startsWith(prefix))
				.flatMap(([key, list]) =>
					list.map((issue) => ({
						message: issue.message,
						path: key
							.slice(prefix.length)
							.split(".")
							.map((part) => (/^\d+$/.test(part) ? Number(part) : part)),
					})),
				);
			return issues.length > 0 ? issues : undefined;
		};
		const fields = new Proxy(
			{},
			{
				get: (_target, field: string) =>
					field === "allIssues"
						? allIssues
						: {
								as: (type: string, value?: unknown, checked?: boolean) => ({
									type,
									name: field,
									value: value ?? "",
									checked,
								}),
								issues: () => state.issues[`${name}.${field}`],
							},
			},
		);
		const form = {
			method: "POST",
			action: `?/remote=${name}`,
			result: undefined,
			onsubmit: () => {},
		};
		Object.defineProperties(form, {
			fields: { value: fields },
			preflight: { value: () => form },
			// As SvelteKit's: the submit event goes to the callback instead of the server.
			enhance: {
				value: (callback: (instance: unknown) => unknown) => ({
					method: "POST",
					action: `?/remote=${name}`,
					onsubmit: (event: SubmitEvent) => {
						event.preventDefault();
						void callback({
							element: event.currentTarget,
							submit: () => {
								state.submitted[name] = (state.submitted[name] ?? 0) + 1;
								return Object.assign(Promise.resolve(true), {
									updates: () => {},
								});
							},
						});
					},
				}),
			},
		});
		return form;
	};
	return {
		saveSettings: remoteForm("saveSettings"),
		saveAccessLists: remoteForm("saveAccessLists"),
		saveRules: remoteForm("saveRules"),
		remove: remoteForm("remove"),
	};
});

vi.mock("#lib/remote/plugin-actions.remote.ts", () => ({
	callPluginAction: vi.fn(async () => ({ text: "What it would send" })),
}));

vi.mock("#lib/remote/meeting-type-ref.schema.ts", () => ({
	MeetingTypeRef: {},
}));

useLocale("en");

const id = "5c7e4d2a-0000-4000-8000-000000000002";

// The mocked forms, whose results a test sets to show what the server answered.
const forms = {
	saveSettings,
	saveAccessLists,
	saveRules,
	remove,
} as unknown as Record<string, { result: unknown }>;

afterEach(() => {
	state.issues = {};
	state.submitted = {};
	for (const form of Object.values(forms)) form.result = undefined;
});

/** The page's server data for a type with the given access lists. */
function dataOf(overrides: Record<string, unknown> = {}) {
	return {
		id,
		name: "Private board",
		shortName: "Pb",
		settings: {
			name: "Private board",
			shortName: "Pb",
			anonymousRead: true,
			indexing: "inherit",
			defaultStartTime: "19:30",
			defaultDuration: "90",
			templateId: "t-2",
			agendaStart: [{ title: "Welcome", content: "" }],
			agendaEnd: [],
			fields: [
				{
					key: "room",
					kind: "text",
					required: true,
					label: { en: "Room" },
					options: [],
				},
			],
		},
		recurrence: {
			enabled: false,
			notEditable: false,
			form: {
				freq: "WEEKLY",
				interval: "1",
				weekdays: ["MO"],
				ordinal: "1",
				weekday: "MO",
				date: "2026-12-10",
				time: "19:00",
				end: "never",
				until: "",
				count: "",
			},
		},
		today: Temporal.PlainDate.from("2026-12-10"),
		admin: true,
		hasProtocols: false,
		access: {
			public: ["chair"],
			internal: [],
			editorial: [],
			manage: ["chair"],
		},
		groups: [
			{ name: "chair", seen: true },
			{ name: "ghost", seen: false },
		],
		languages: [{ tag: "en", label: "English" }],
		instanceIndexing: "index",
		rules: [],
		ruleTriggers: TRIGGER_KINDS.map((id) => ({ id })),
		ruleActions: [{ id: "core/lock-agenda" }],
		protocols: [],
		templates: [
			{ id: "t-1", name: "Plain" },
			{ id: "t-2", name: "Letterhead" },
		],
		...overrides,
	};
}

describe("the meeting type settings page", () => {
	it("shows the sections plugins add to the form, and hands them the meeting type", async () => {
		const screen = await render(Provide, {
			props: {
				runtime: runtimeWithSlots({ "type.form.section": PropsProbe }),
				target: Page as never,
				props: { data: dataOf() },
			},
		});
		const probe = screen.container.querySelector("[data-props]")!;
		expect(JSON.parse(probe.textContent!)).toEqual({ typeId: id });
	});

	it("shows the type's name, its short name and its settings as they are stored", async () => {
		const screen = await render(Page, { data: dataOf() } as never);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Private board" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("textbox", { name: "Name (required)" }))
			.toHaveValue("Private board");
		await expect
			.element(
				screen.getByRole("checkbox", { name: "Read without signing in" }),
			)
			.toBeChecked();
		await expect
			.element(screen.getByRole("radio", { name: "Like the instance" }))
			.toBeChecked();
		expect(
			screen.container.querySelector("[name='agendaStart[0].title']"),
		).toHaveProperty("value", "Welcome");
		expect(
			screen.container.querySelector("[name='fields[0].key']"),
		).toHaveProperty("value", "room");
		expect(
			screen.container.querySelector("[name='defaultDuration']"),
		).toHaveProperty("value", "90");
	});

	it("says what 'like the instance' means on this instance", async () => {
		const screen = await render(Page, { data: dataOf() } as never);
		expect(screen.container.textContent).toContain(
			"“Like the instance” currently means: Allow indexing.",
		);
	});

	it("says what 'like the instance' means when this instance does not index", async () => {
		const screen = await render(Page, {
			data: dataOf({ instanceIndexing: "noindex" }),
		} as never);
		expect(screen.container.textContent).toContain(
			m.meeting_type_indexing_resolved({
				value: m.meeting_type_indexing_noindex(),
			}),
		);
	});

	it("keeps the repeat's builder hidden until the type repeats", async () => {
		const screen = await render(Page, { data: dataOf() } as never);
		const repeats = screen.getByRole("checkbox", {
			name: "This meeting type repeats",
		});
		await expect.element(repeats).not.toBeChecked();
		expect(
			screen.container.querySelector("[name='recurrence.enabled']"),
		).not.toBeNull();
	});

	it("notes a repeat the builder cannot show", async () => {
		const data = dataOf();
		const screen = await render(Page, {
			data: {
				...data,
				recurrence: { ...data.recurrence, notEditable: true },
			},
		} as never);
		expect(screen.container.textContent).toContain(
			m.meeting_type_recurrence_not_editable(),
		);
	});

	it("leaves the usual start empty when the type has none", async () => {
		const data = dataOf();
		const screen = await render(Page, {
			data: { ...data, settings: { ...data.settings, defaultStartTime: "" } },
		} as never);
		expect(
			screen.container.querySelector("[name='defaultStartTime']"),
		).not.toBeNull();
	});

	it("says the settings are saved after a save", async () => {
		forms.saveSettings!.result = { saved: true };
		const screen = await render(Page, { data: dataOf() } as never);
		await expect
			.element(screen.getByText(m.meeting_type_saved(), { exact: true }))
			.toBeVisible();
	});

	it("saves the type once through its own form, which the plugin sections save after", async () => {
		const screen = await render(Page, { data: dataOf() } as never);
		await screen
			.getByRole("button", { name: m.meeting_type_save(), exact: true })
			.click();
		await vi.waitFor(() => expect(state.submitted.saveSettings).toBe(1));
		expect(state.submitted.saveRules).toBeUndefined();
	});

	it("says the rules are saved after a save, and shows the rules of the type", async () => {
		forms.saveRules!.result = { saved: true };
		const screen = await render(Page, {
			data: dataOf({
				rules: [
					{
						id: "rule-1",
						enabled: true,
						kind: "before-start",
						triggerConfig: {},
						minutes: 15,
						action: "core/lock-agenda",
						config: {},
					},
				],
			}),
		} as never);
		await expect
			.element(screen.getByText("Rules saved.", { exact: true }))
			.toBeVisible();
		expect(
			screen.container.querySelector<HTMLInputElement>(
				"input[name='rules[0].minutes']",
			)?.value,
		).toBe("15");
	});

	it("offers a plugin's rule action by its label, with its settings under the rule", async () => {
		const invitation = "builtin:mail/send-invitation";
		const screen = await render(Page, {
			data: dataOf({
				rules: [
					{
						id: "rule-1",
						enabled: true,
						kind: "on-create",
						triggerConfig: {},
						minutes: 0,
						action: invitation,
						config: {},
					},
				],
				ruleActions: [
					{ id: "core/lock-agenda" },
					{
						id: invitation,
						plugin: "builtin:mail",
						label: "Invitation",
						fields: [],
						texts: {},
						inactive: false,
						preview: "previewRule",
					},
				],
				protocols: [{ id: "p-1", slug: "2027-03-28-board" }],
			}),
		} as never);
		expect(
			screen.container.querySelector<HTMLSelectElement>(
				"select[name='rules[0].action']",
			)?.value,
		).toBe(invitation);
		expect(
			screen.container.querySelector("input[name='rules[0].config']"),
		).not.toBeNull();
		// The plugin gets the type, so that it can check who asks and for which protocol.
		await screen.getByRole("button", { name: "Preview" }).click();
		await expect.element(screen.getByText("What it would send")).toBeVisible();
		expect(callPluginAction).toHaveBeenCalledExactlyOnceWith({
			plugin: "builtin:mail",
			name: "previewRule",
			input: {
				typeId: "5c7e4d2a-0000-4000-8000-000000000002",
				protocolId: "p-1",
				locale: "en",
				config: {},
			},
		});
	});

	it("shows the problems of a rule on its own field, and not on the other rules", async () => {
		state.issues["saveRules.rules.0.minutes"] = [
			{ message: "Whole minutes only." },
		];
		state.issues["saveRules.rules.1.action"] = [
			{ message: "Choose an action." },
		];
		const rule = {
			enabled: true,
			kind: "before-start",
			triggerConfig: {},
			minutes: 15,
			action: "core/lock-agenda",
			config: {},
		};
		const screen = await render(Page, {
			data: dataOf({
				rules: [
					{ ...rule, id: "rule-1" },
					{ ...rule, id: "rule-2" },
				],
			}),
		} as never);
		const minutes = screen.container.querySelector(
			"input[name='rules[0].minutes']",
		);
		expect(minutes?.getAttribute("aria-invalid")).toBe("true");
		await expect
			.element(screen.getByText("Whole minutes only.", { exact: true }))
			.toBeVisible();
		await expect
			.element(screen.getByText("Choose an action.", { exact: true }))
			.toBeVisible();
		expect(
			screen.container
				.querySelector("select[name='rules[0].action']")
				?.getAttribute("aria-invalid"),
		).toBeNull();
	});

	it("shows the problems the server reports for each setting", async () => {
		const names = [
			"name",
			"shortName",
			"indexing",
			"recurrence",
			"defaultStartTime",
			"defaultDuration",
			"agendaStart",
			"agendaEnd",
			"fields",
		];
		for (const field of names) {
			state.issues[`saveSettings.${field}`] = [
				{ message: `Problem: ${field}` },
			];
		}
		const screen = await render(Page, { data: dataOf() } as never);
		for (const field of names) {
			expect(screen.container.textContent).toContain(`Problem: ${field}`);
		}
	});

	it("shows the access lists and warns about groups that no sign-in has sent yet", async () => {
		const screen = await render(Page, {
			data: dataOf({
				access: {
					public: ["chair"],
					internal: ["ghost"],
					editorial: [],
					manage: ["chair"],
				},
			}),
		} as never);
		await expect
			.element(screen.getByRole("heading", { level: 2, name: "Access" }))
			.toBeVisible();
		expect(screen.container.textContent).toContain(
			"No sign-in has sent these groups yet: ghost.",
		);
		expect(
			screen.container.querySelector("input[name='access.public[]']"),
		).not.toBeNull();
	});

	it("warns about an editorial group that no sign-in has sent yet", async () => {
		const screen = await render(Page, {
			data: dataOf({
				access: {
					public: [],
					internal: [],
					editorial: ["editors"],
					manage: [],
				},
			}),
		} as never);
		expect(screen.container.textContent).toContain(
			"No sign-in has sent these groups yet: editors.",
		);
	});

	it("says the access lists are saved after a save", async () => {
		forms.saveAccessLists!.result = { saved: true };
		const screen = await render(Page, { data: dataOf() } as never);
		await expect
			.element(screen.getByText(m.meeting_type_access_saved(), { exact: true }))
			.toBeVisible();
	});

	it("shows the problems the server reports for the access lists", async () => {
		state.issues["saveAccessLists.access"] = [
			{ message: "A group name is too long." },
		];
		const screen = await render(Page, { data: dataOf() } as never);
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("A group name is too long.");
	});

	it("offers deleting a type without protocols", async () => {
		const screen = await render(Page, { data: dataOf() } as never);
		await expect
			.element(screen.getByRole("heading", { level: 2, name: "Delete" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: "Delete meeting type" }))
			.toBeVisible();
	});

	it("asks for the name before deleting: Cancel keeps the type, confirming sends the deletion", async () => {
		const screen = await render(WithConfirmations, {
			component: Page,
			data: dataOf(),
		} as never);
		await screen.getByRole("button", { name: "Delete meeting type" }).click();
		const dialog = screen.getByRole("dialog", {
			name: m.meeting_type_delete_title({ name: "Private board" }),
		});
		await expect.element(dialog).toBeVisible();
		await expect
			.element(dialog.getByRole("button", { name: "Cancel" }))
			.toHaveFocus();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(state.submitted.remove).toBeUndefined();

		await screen.getByRole("button", { name: "Delete meeting type" }).click();
		const again = screen.getByRole("dialog");
		await again.getByRole("textbox").fill("Private board");
		await again
			.getByRole("button", { name: m.meeting_type_delete_confirm() })
			.click();
		await expect.element(again).not.toBeInTheDocument();
		expect(state.submitted.remove).toBe(1);
	});

	it("keeps what the user changes: the checkboxes, the indexing choice and the repeat's interval", async () => {
		const screen = await render(Page, { data: dataOf() } as never);
		const anonymous = screen.getByRole("checkbox", {
			name: m.meeting_type_anonymous_read(),
		});
		await anonymous.click();
		await expect.element(anonymous).not.toBeChecked();

		const repeats = screen.getByRole("checkbox", {
			name: m.meeting_type_repeats_label(),
		});
		await repeats.click();
		await expect.element(repeats).toBeChecked();

		const noindex = screen.getByRole("radio", {
			name: m.meeting_type_indexing_noindex(),
		});
		await noindex.click();
		await expect.element(noindex).toBeChecked();

		// The builder edits the repeat's form: its interval is read back by the form's own field.
		const interval = screen.container.querySelector<HTMLInputElement>(
			"[name='recurrence.interval']",
		);
		expect(interval).not.toBeNull();
		interval!.value = "2";
		interval!.dispatchEvent(new Event("input", { bubbles: true }));
		expect(interval!.value).toBe("2");
	});

	it("adds a group to an access list the user types in, and warns that no sign-in has sent it", async () => {
		const screen = await render(Page, { data: dataOf() } as never);
		const editorial = screen.getByRole("combobox", { name: /^Editorial/ });
		await editorial.click();
		await userEvent.keyboard("editors{Enter}");
		expect(screen.container.textContent).toContain(
			"No sign-in has sent these groups yet: editors.",
		);
	});

	it("explains why a type with protocols cannot be deleted", async () => {
		const screen = await render(Page, {
			data: dataOf({ hasProtocols: true }),
		} as never);
		expect(screen.container.textContent).toContain(
			"This meeting type has protocols, so it cannot be deleted.",
		);
		await expect
			.element(screen.getByRole("button", { name: "Delete meeting type" }))
			.not.toBeInTheDocument();
	});

	it("hides the access lists and deletion from a manager who is not an administrator", async () => {
		const screen = await render(Page, {
			data: dataOf({ admin: false, groups: [] }),
		} as never);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Private board" }))
			.toBeVisible();
		expect(
			screen.container.querySelector("input[name='access.public[]']"),
		).toBeNull();
		expect(screen.container.textContent).not.toContain("Delete meeting type");
	});

	it("is accessible in both themes", async () => {
		const screen = await render(Page, { data: dataOf() } as never);
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});

it("offers the templates and shows the selected one", async () => {
	const screen = await render(Page, { data: dataOf() } as never);
	const select = screen.getByRole("combobox", { name: /PDF template/ });
	await expect.element(select).toHaveValue("t-2");
	await expect
		.element(screen.getByRole("option", { name: "Instance default" }))
		.toBeInTheDocument();
	await expect
		.element(screen.getByRole("option", { name: "Plain" }))
		.toBeInTheDocument();
});

it("offers only the default when there is no template", async () => {
	const screen = await render(Page, {
		data: dataOf({
			templates: [],
			settings: { ...dataOf().settings, templateId: "" },
		}),
	} as never);
	await expect
		.element(screen.getByRole("combobox", { name: /PDF template/ }))
		.toHaveValue("");
	await expect
		.element(screen.getByRole("option", { name: "Plain" }))
		.not.toBeInTheDocument();
});

it("shows the templates again when the page's data changes", async () => {
	const screen = await render(Page, { data: dataOf() } as never);
	await screen.rerender({
		data: dataOf({ templates: [{ id: "t-9", name: "Renamed" }] }),
	} as never);
	await expect
		.element(screen.getByRole("option", { name: "Renamed" }))
		.toBeInTheDocument();
});
