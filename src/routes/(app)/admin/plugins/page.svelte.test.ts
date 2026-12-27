import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import WithConfirmations from "../../../../../tests/helpers/WithConfirmations.svelte";
import Provide from "../../../../../tests/helpers/plugin-client/Provide.svelte";
import Widget from "../../../../../tests/helpers/plugin-client/Widget.svelte";
import Page from "./+page.svelte";

const outcomes = vi.hoisted(() => ({
	// The results of the last removal per plugin (what the remote form answers after a submit).
	purge: {} as Record<string, { purged: true }>,
	// The plugin ids whose forms were submitted, in order.
	submitted: [] as string[],
	// What the next submit rejects with, if anything (a refused enable answers with the typed error).
	rejection: undefined as unknown,
	// The answer of a plugin's disable form (a refusal of another plugin), by plugin.
	disabled: {} as Record<string, { refused: string }>,
	// The settings saved, in order, and the issues the next save answers with.
	saves: [] as { id: string; patch: Record<string, unknown> }[],
	saveIssues: [] as { path: string; message: string }[],
}));

// The remote functions as the page calls them: each keyed form has its result and its enhancer.
vi.mock("#lib/remote/plugins.remote.ts", () => {
	const keyed = (results: Record<string, unknown>) => ({
		for: (key: string) => ({
			result: results[key],
			pending: 0,
			fields: {
				allIssues: () => [],
				id: {
					as: (type: string, value: string) => ({ type, name: "id", value }),
				},
				force: {
					as: (type: string, value: string) => ({ type, name: "force", value }),
				},
			},
			// As SvelteKit's: the submit event goes to the callback instead of the server.
			enhance: (callback: (instance: unknown) => unknown) => ({
				method: "POST",
				action: "?/remote=plugin",
				onsubmit: (event: SubmitEvent) => {
					event.preventDefault();
					const form = event.currentTarget as HTMLFormElement;
					void callback({
						element: form,
						submit: () => {
							const sent = new FormData(form);
							outcomes.submitted.push(
								[sent.get("id"), ...sent.getAll("force")].join(" "),
							);
							const answer =
								outcomes.rejection === undefined
									? Promise.resolve(true)
									: Promise.reject(outcomes.rejection);
							return Object.assign(answer, {
								updates: () => {},
							});
						},
					});
				},
			}),
			preflight(this: unknown) {
				return this;
			},
		}),
	});
	return {
		enable: keyed({}),
		disable: keyed(outcomes.disabled),
		purge: keyed(outcomes.purge),
		saveGlobalSettings: async (input: {
			id: string;
			patch: Record<string, unknown>;
		}) => {
			outcomes.saves.push(input);
			return { issues: outcomes.saveIssues };
		},
	};
});

useLocale("en");

const plugins = [
	{
		id: "fixture:alpha",
		title: "Alpha notes",
		description: "Notes for the alpha fixture",
		version: "1.0.0",
		installedVersion: undefined,
		enabled: false,
		running: false,
		status: "disabled" as const,
		reasons: [],
		warnings: [],
		hints: [],
		dependencies: [],
		dependents: [],
		degradedDependents: [],
		hasData: false,
	},
	{
		id: "fixture:beta",
		title: "Beta calendar",
		description: "Calendar for the beta fixture",
		version: "2.0.0",
		installedVersion: "1.0.0",
		enabled: true,
		running: false,
		status: "blocked" as const,
		reasons: ["It requires fixture:alpha ^1.0.0, which is not installed."],
		warnings: [],
		hints: ["Recommended: enable fixture:gamma."],
		dependencies: [
			{
				relation: "Requires fixture:alpha ^1.0.0",
				state: "fixture:alpha is not installed.",
			},
		],
		dependents: [],
		degradedDependents: [],
		hasData: true,
	},
	{
		id: "fixture:gamma",
		title: "Gamma reports",
		description: "Reports for the gamma fixture",
		version: "1.0.0",
		installedVersion: "1.0.0",
		enabled: true,
		running: true,
		status: "running" as const,
		reasons: [],
		warnings: [
			"fixture:gamma 2.0.0 is installed, but this plugin needs ^1.0.0; it runs without fixture:gamma.",
		],
		hints: [],
		dependencies: [],
		dependents: ["fixture:beta"],
		degradedDependents: [],
		datasetAccess: "It can read all data of this instance and of its plugins.",
		protocolAccess: ["It can create planned protocols by itself."],
		hasData: true,
	},
];

/** The languages of the instance, as the root layout gives them; one is turned off. */
const languages = [
	{ locale: "en", label: "English 100%", disabled: false },
	{ locale: "de", label: "Deutsch (German) 98%", disabled: false },
	{ locale: "fr", label: "français (French) 40%", disabled: true },
];

describe("the plugin admin page", () => {
	it("lists every plugin with its status as text, and its actions", async () => {
		render(Page, { data: { epoch: 3, plugins, settings: {} } } as never);
		await expect
			.element(page.getByRole("heading", { level: 1, name: "Plugins" }))
			.toBeVisible();
		await expect
			.element(page.getByText("It can create planned protocols by itself."))
			.toBeVisible();
		await expect.element(page.getByText("Cannot run")).toBeVisible();
		await expect.element(page.getByText("Disabled")).toBeVisible();
		await expect.element(page.getByText("Running")).toBeVisible();
		await expect
			.element(page.getByRole("button", { name: "Enable Alpha notes" }))
			.toBeVisible();
		await expect
			.element(page.getByRole("button", { name: "Disable Beta calendar" }))
			.toBeVisible();
		await expect
			.element(
				page.getByText(
					"It requires fixture:alpha ^1.0.0, which is not installed.",
				),
			)
			.toBeVisible();
	});

	it("shows the warnings, the suggestions and the plugins that use a plugin", async () => {
		render(Page, { data: { epoch: 3, plugins, settings: {} } } as never);
		await expect
			.element(page.getByText("Recommended: enable fixture:gamma."))
			.toBeVisible();
		await expect.element(page.getByText("Used by fixture:beta.")).toBeVisible();
		await expect
			.element(
				page.getByText(
					"It can read all data of this instance and of its plugins.",
				),
			)
			.toBeVisible();
		await expect
			.element(
				page.getByText(
					"fixture:gamma 2.0.0 is installed, but this plugin needs ^1.0.0; it runs without fixture:gamma.",
				),
			)
			.toBeVisible();
	});

	it("offers the removal of data only for a disabled plugin that has data", async () => {
		const [alpha] = plugins;
		const screen = await render(Page, {
			data: {
				epoch: 3,
				plugins: [{ ...alpha, hasData: true }],
				settings: {},
			},
		} as never);
		const remove = page.getByRole("button", { name: "Remove data" });
		await expect.element(remove).toBeVisible();
		// Enabled plugins keep their data, and a plugin without data has nothing to remove.
		await screen.rerender({
			data: { epoch: 3, plugins, settings: {} },
		} as never);
		await expect.element(remove).not.toBeInTheDocument();
	});

	for (const { title, change, report, also } of [
		{
			title: "an enable with the plugins it starts",
			change: { id: "fixture:gamma", enabled: true, also: ["fixture:beta"] },
			report: "Gamma reports is enabled.",
			also: "Enabling it also starts fixture:beta.",
		},
		{
			title: "a disable with the plugins it stops",
			change: { id: "fixture:alpha", enabled: false, also: ["fixture:beta"] },
			report: "Alpha notes is disabled.",
			also: "Disabling it also stops fixture:beta.",
		},
		{
			title: "an enable that starts no other plugin",
			change: { id: "fixture:gamma", enabled: true, also: [] },
			report: "Gamma reports is enabled.",
			also: undefined,
		},
	]) {
		it(`reports ${title}`, async () => {
			render(Page, {
				data: { epoch: 4, plugins, settings: {}, change },
			} as never);
			await expect.element(page.getByRole("status")).toHaveTextContent(report);
			if (also) await expect.element(page.getByText(also)).toBeVisible();
			else {
				await expect
					.element(page.getByText(/also (starts|stops)/))
					.not.toBeInTheDocument();
			}
		});
	}

	it("reports no change that no longer holds", async () => {
		const change = { id: "fixture:alpha", enabled: true, also: [] };
		render(Page, {
			data: { epoch: 4, plugins, settings: {}, change },
		} as never);
		await expect
			.element(page.getByRole("button", { name: "Enable Alpha notes" }))
			.toBeVisible();
		await expect.element(page.getByRole("status")).not.toBeInTheDocument();
	});

	it("shows the reason an enable was refused beside the plugin, and clears it on the next try", async () => {
		const screen = await render(Page, {
			data: { epoch: 3, plugins, settings: {} },
		} as never);
		const enable = screen.getByRole("button", { name: "Enable Alpha notes" });
		outcomes.rejection = {
			status: 409,
			body: {
				message: "The plugin cannot run with the plugins that are enabled.",
			},
		};
		await enable.click();
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent(
				"The plugin cannot run with the plugins that are enabled.",
			);
		await expectNoAxeViolationsInBothThemes();
		outcomes.rejection = undefined;
		await enable.click();
		await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
	});

	it("asks before disabling a plugin, and disables it once confirmed", async () => {
		const screen = await render(WithConfirmations, {
			component: Page,
			data: { epoch: 3, plugins, settings: {} },
		});
		const button = screen.getByRole("button", {
			name: "Disable Gamma reports",
		});
		const dialog = screen.getByRole("dialog", {
			name: "Disable Gamma reports?",
		});
		outcomes.submitted.length = 0;
		await button.click();
		await expectNoAxeViolationsInBothThemes();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(outcomes.submitted).toEqual([]);
		await button.click();
		await dialog.getByRole("button", { name: "Disable plugin" }).click();
		await expect.poll(() => outcomes.submitted).toEqual(["fixture:gamma"]);
	});

	it("shows why another plugin refuses a disable, and lets the admin disable it anyway", async () => {
		outcomes.disabled["fixture:gamma"] = { refused: "Beta needs its data" };
		outcomes.submitted.length = 0;
		try {
			const screen = await render(WithConfirmations, {
				component: Page,
				data: { epoch: 3, plugins, settings: {} },
			});
			await expect
				.element(screen.getByRole("alert"))
				.toHaveTextContent("Another plugin objects: Beta needs its data");
			await expectNoAxeViolationsInBothThemes(screen.container);
			await screen
				.getByRole("button", { name: "Disable anyway: Gamma reports" })
				.click();
			const dialog = screen.getByRole("dialog");
			await expect
				.element(dialog.getByText("Beta needs its data"))
				.toBeVisible();
			await dialog.getByRole("button", { name: "Disable plugin" }).click();
			await expect
				.poll(() => outcomes.submitted)
				.toEqual(["fixture:gamma yes"]);
		} finally {
			delete outcomes.disabled["fixture:gamma"];
		}
	});

	it("warns that optional plugins will degrade before disabling a plugin they use", async () => {
		const [, , gamma] = plugins;
		const screen = await render(WithConfirmations, {
			component: Page,
			data: {
				epoch: 3,
				plugins: [
					...plugins.slice(0, 2),
					{ ...gamma, degradedDependents: ["fixture:beta"] },
				],
				settings: {},
			},
		});
		await screen.getByRole("button", { name: "Disable Gamma reports" }).click();
		const dialog = screen.getByRole("dialog", {
			name: "Disable Gamma reports?",
		});
		await expect
			.element(
				dialog.getByText(
					"These optional plugins keep running without it and lose its features: fixture:beta.",
				),
			)
			.toBeVisible();
		await dialog.getByRole("button", { name: "Cancel" }).click();
	});

	it("names no plugin that degrades when no running plugin uses the one disabled", async () => {
		const [, , gamma] = plugins;
		const screen = await render(WithConfirmations, {
			component: Page,
			data: {
				epoch: 3,
				plugins: [...plugins.slice(0, 2), gamma],
				settings: {},
			},
		});
		await screen.getByRole("button", { name: "Disable Gamma reports" }).click();
		const dialog = screen.getByRole("dialog", {
			name: "Disable Gamma reports?",
		});
		await expect
			.element(dialog.getByRole("button", { name: "Cancel" }))
			.toBeVisible();
		expect(dialog.element().textContent).not.toContain(
			"keep running without it",
		);
		await dialog.getByRole("button", { name: "Cancel" }).click();
	});

	it("asks for the plugin's id before removing its data, and Cancel keeps it", async () => {
		const [alpha] = plugins;
		const screen = await render(WithConfirmations, {
			component: Page,
			data: {
				epoch: 3,
				plugins: [{ ...alpha, hasData: true }],
				settings: {},
			},
		});
		await screen.getByRole("button", { name: "Remove data" }).click();
		const dialog = screen.getByRole("dialog", {
			name: "Remove the data of Alpha notes?",
		});
		await expect.element(dialog).toBeVisible();
		await expect
			.element(dialog.getByRole("button", { name: "Remove data" }))
			.toBeDisabled();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
	});

	it("reports a removal of data once it is done", async () => {
		const [alpha] = plugins;
		outcomes.purge["fixture:alpha"] = { purged: true };
		try {
			render(Page, {
				data: {
					epoch: 3,
					plugins: [{ ...alpha, hasData: true }],
					settings: {},
				},
			} as never);
			await expect
				.element(page.getByText("The data of Alpha notes was removed."))
				.toBeVisible();
		} finally {
			delete outcomes.purge["fixture:alpha"];
		}
	});

	it("removes the data once the plugin's id is typed and confirmed", async () => {
		const [alpha] = plugins;
		outcomes.submitted.length = 0;
		const screen = await render(WithConfirmations, {
			component: Page,
			data: {
				epoch: 3,
				plugins: [{ ...alpha, hasData: true }],
				settings: {},
			},
		});
		await screen.getByRole("button", { name: "Remove data" }).click();
		const dialog = screen.getByRole("dialog", {
			name: "Remove the data of Alpha notes?",
		});
		await dialog
			.getByLabelText("To confirm, type “fixture:alpha”.")
			.fill("fixture:alpha");
		await dialog.getByRole("button", { name: "Remove data" }).click();
		await expect.poll(() => outcomes.submitted).toEqual(["fixture:alpha"]);
	});

	it("has no accessibility violations in either theme", async () => {
		render(Page, { data: { epoch: 3, plugins, settings: {} } } as never);
		await expectNoAxeViolationsInBothThemes();
	});

	it("shows the global settings of a plugin with the texts of its fields", async () => {
		const settings = {
			"fixture:gamma": {
				fields: [
					{
						key: "greeting",
						path: "greeting",
						optional: false,
						secret: false,
						kind: "text",
						format: "text",
						title: "plugin_fixture_gamma_greeting_title",
					},
				],
				values: { greeting: "Hallo" },
				secrets: [],
				texts: { plugin_fixture_gamma_greeting_title: "Greeting" },
			},
		};
		render(Page, { data: { epoch: 3, plugins, settings, languages } } as never);
		await expect
			.element(page.getByRole("textbox", { name: "Greeting" }))
			.toHaveValue("Hallo");
	});

	it("shows a setting with a value per language for every language that is on", async () => {
		const text = {
			optional: true,
			secret: false,
			kind: "text",
			format: "text",
		};
		const settings = {
			"fixture:gamma": {
				fields: [
					{
						key: "greeting",
						path: "greeting",
						kind: "languages",
						optional: true,
						secret: false,
						title: "plugin_fixture_gamma_greeting_title",
						item: { ...text, key: "", path: "greeting" },
					},
				],
				values: { greeting: { de: "Hallo" } },
				secrets: [],
				texts: { plugin_fixture_gamma_greeting_title: "Greeting" },
			},
		};
		await render(Page, {
			data: { epoch: 3, plugins, settings, languages },
		} as never);
		const group = page.getByRole("group", { name: "Greeting" });
		await expect
			.element(group.getByRole("textbox", { name: "Deutsch" }))
			.toHaveValue("Hallo");
		await expect
			.element(group.getByRole("textbox", { name: "English" }))
			.toHaveValue("");
		await expect
			.element(group.getByRole("textbox", { name: "français" }))
			.not.toBeInTheDocument();
	});

	it("renders the custom control a plugin provides for a settings widget and saves what it reports", async () => {
		const settings = {
			"fixture:gamma": {
				fields: [
					{
						key: "group",
						path: "group",
						optional: true,
						secret: false,
						kind: "text",
						format: "text",
						widget: "people-group",
						title: "plugin_fixture_gamma_group_title",
					},
				],
				values: { group: "g-1" },
				secrets: [],
				texts: { plugin_fixture_gamma_group_title: "Group" },
			},
		};
		outcomes.saves.length = 0;
		outcomes.saveIssues = [];
		const runtime = {
			settingWidgets: () => ["people-group"],
			slots: () => [{ plugin: "fixture:gamma", order: 0, component: Widget }],
		};
		await render(Provide, {
			props: {
				runtime: runtime as never,
				target: Page,
				props: { data: { epoch: 3, plugins, settings, languages } },
			},
		});
		await page.getByRole("button", { name: "Group: g-1" }).click();
		await page.getByRole("button", { name: "Save settings" }).click();
		await expect
			.poll(() => outcomes.saves.at(-1)?.patch)
			.toEqual({ group: "g-7" });
	});

	it("names a settings field by its key when the plugin has no text for it, and confirms a save", async () => {
		const settings = {
			"fixture:gamma": {
				fields: [
					{
						key: "other",
						path: "other",
						optional: false,
						secret: false,
						kind: "text",
						format: "text",
						title: "plugin_fixture_gamma_other_title",
					},
				],
				values: { other: "Hallo" },
				secrets: [],
				texts: {
					plugin_fixture_gamma_other_title: "plugin_fixture_gamma_other_title",
				},
			},
		};
		outcomes.saves.length = 0;
		outcomes.saveIssues = [];
		render(Page, { data: { epoch: 3, plugins, settings, languages } } as never);
		await expect
			.element(
				page.getByRole("textbox", { name: "plugin_fixture_gamma_other_title" }),
			)
			.toHaveValue("Hallo");
		await page.getByRole("button", { name: "Save settings" }).click();
		await expect
			.element(page.getByText("The settings were saved."))
			.toBeVisible();
	});

	it("saves the settings of a plugin through the command, and shows what the schema refuses", async () => {
		const settings = {
			"fixture:gamma": {
				fields: [
					{
						key: "greeting",
						path: "greeting",
						optional: false,
						secret: false,
						kind: "text",
						format: "text",
						title: "plugin_fixture_gamma_greeting_title",
					},
				],
				values: { greeting: "Hallo" },
				secrets: [],
				texts: { plugin_fixture_gamma_greeting_title: "Greeting" },
			},
		};
		outcomes.saves.length = 0;
		outcomes.saveIssues = [{ path: "greeting", message: "Too short." }];
		try {
			render(Page, {
				data: { epoch: 3, plugins, settings, languages },
			} as never);
			await page.getByRole("button", { name: "Save settings" }).click();
			await expect.poll(() => outcomes.saves.length).toBe(1);
			expect(outcomes.saves[0]).toEqual({
				id: "fixture:gamma",
				patch: { greeting: "Hallo" },
			});
			await expect
				.element(page.getByText("This value is not valid."))
				.toBeVisible();
		} finally {
			outcomes.saveIssues = [];
		}
	});

	it("tells an admin that a secret setting already has a stored value", async () => {
		const settings = {
			"fixture:gamma": {
				fields: [
					{
						key: "token",
						path: "token",
						optional: false,
						secret: true,
						kind: "text",
						format: "text",
						title: "plugin_fixture_gamma_token_title",
					},
				],
				values: {},
				secrets: ["token"],
				texts: { plugin_fixture_gamma_token_title: "Token" },
			},
		};
		render(Page, { data: { epoch: 3, plugins, settings, languages } } as never);
		await expect
			.element(
				page.getByText("A value is stored. Leave the field empty to keep it."),
			)
			.toBeVisible();
	});

	it("shows the empty state when no plugin is part of the build", async () => {
		render(Page, { data: { epoch: 0, plugins: [], settings: {} } } as never);
		await expect
			.element(page.getByText("No plugin is part of this build."))
			.toBeVisible();
	});
});

describe("the update check section of the plugin admin", () => {
	const updates = [
		{
			specifier: "github.com/acme/tingbok-budget@v1.0.0",
			status: "newer" as const,
			pinned: "v1.0.0",
			newest: "v1.1.0",
			released: "2026-03-04",
			detail: undefined,
		},
		{
			specifier: "github.com/acme/tingbok-printer@v0.3.1",
			status: "current" as const,
			pinned: "v0.3.1",
			newest: "v0.3.1",
			released: "2026-02-01",
			detail: undefined,
		},
		{
			specifier: "https://git.example.org/team/tingbok-minutes.git@v2.0.0",
			status: "error" as const,
			pinned: undefined,
			newest: undefined,
			released: undefined,
			detail: "fatal: unable to access the repository",
		},
		{
			specifier: "github.com/acme/tingbok-maps@feature",
			status: "unchecked" as const,
			pinned: undefined,
			newest: undefined,
			released: undefined,
			detail: undefined,
		},
	];

	it("shows each pinned plugin with its result, naming the status in text", async () => {
		render(Page, {
			data: { epoch: 3, plugins, settings: {}, updates },
		} as never);
		await expect
			.element(page.getByRole("heading", { level: 2, name: "Plugin updates" }))
			.toBeVisible();
		await expect
			.element(page.getByText("A newer release is available"))
			.toBeVisible();
		await expect.element(page.getByText("Up to date")).toBeVisible();
		await expect.element(page.getByText("Check failed")).toBeVisible();
		await expect.element(page.getByText("Not checked yet")).toBeVisible();
		await expect
			.element(page.getByText("Pinned v1.0.0, newest v1.1.0"))
			.toBeVisible();
		await expect
			.element(page.getByText("Newest release from 2026-03-04"))
			.toBeVisible();
		await expect
			.element(page.getByText("fatal: unable to access the repository"))
			.toBeVisible();
	});

	it("shows a pinned plugin that is not compared, such as a branch, with its reason", async () => {
		render(Page, {
			data: {
				epoch: 3,
				plugins,
				settings: {},
				updates: [
					{
						specifier: "github.com/acme/tingbok-maps@feature",
						status: "not-checked" as const,
						pinned: undefined,
						newest: undefined,
						released: undefined,
						detail: "branch feature is not a release",
					},
				],
			},
		} as never);
		await expect
			.element(page.getByText("Not checked", { exact: true }))
			.toBeVisible();
		await expect
			.element(page.getByText("branch feature is not a release"))
			.toBeVisible();
	});

	it("says so when no pinned plugin comes from a git repository", async () => {
		render(Page, {
			data: { epoch: 3, plugins, settings: {}, updates: [] },
		} as never);
		await expect
			.element(page.getByText("No plugin is pinned to a git repository."))
			.toBeVisible();
	});

	it("is hidden while the update check is off", async () => {
		render(Page, {
			data: { epoch: 3, plugins, settings: {}, updates: undefined },
		} as never);
		await expect
			.element(page.getByRole("heading", { name: "Plugin updates" }))
			.not.toBeInTheDocument();
	});

	it("has no accessibility violations in either theme", async () => {
		render(Page, {
			data: { epoch: 3, plugins, settings: {}, updates },
		} as never);
		await expectNoAxeViolationsInBothThemes();
	});
});
