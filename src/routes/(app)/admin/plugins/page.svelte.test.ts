import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import WithConfirmations from "../../../../../tests/helpers/WithConfirmations.svelte";
import Page from "./+page.svelte";

// The results of the last change per plugin (what the remote forms answer after a submit).
const outcomes = vi.hoisted(() => ({
	enable: {} as Record<string, { epoch: number; cascade: string[] }>,
	disable: {} as Record<string, { epoch: number; cascade: string[] }>,
	purge: {} as Record<string, { purged: true }>,
	// The plugin ids whose removal was submitted, in order.
	removed: [] as string[],
	// The settings saved, in order, and the issues the next save answers with.
	saves: [] as { id: string; patch: Record<string, unknown> }[],
	saveIssues: [] as { path: string; message: string }[],
}));

// The remote functions as the page calls them: each keyed form has its result and its enhancer.
vi.mock("#lib/remote/plugins.remote.ts", () => {
	const keyed = (kind: "enable" | "disable" | "purge") => ({
		for: (key: string) => ({
			result: outcomes[kind][key],
			pending: 0,
			fields: { allIssues: () => [] },
			// As SvelteKit's: the submit event goes to the callback instead of the server.
			enhance: (callback: (instance: unknown) => unknown) => ({
				method: "POST",
				action: "?/remote=plugin",
				onsubmit: (event: SubmitEvent) => {
					event.preventDefault();
					void callback({
						element: event.currentTarget,
						submit: () => {
							outcomes.removed.push(String(event.currentTarget));
							return Object.assign(Promise.resolve(true), {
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
		enable: keyed("enable"),
		disable: keyed("disable"),
		purge: keyed("purge"),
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
	},
];

describe("the plugin admin page", () => {
	it("lists every plugin with its status as text, and its actions", async () => {
		render(Page, { data: { epoch: 3, plugins, settings: {} } } as never);
		await expect
			.element(page.getByRole("heading", { level: 1, name: "Plugins" }))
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
					"fixture:gamma 2.0.0 is installed, but this plugin needs ^1.0.0; it runs without fixture:gamma.",
				),
			)
			.toBeVisible();
	});

	it("offers the removal of data only for a disabled plugin that was enabled before", async () => {
		const [alpha] = plugins;
		render(Page, {
			data: {
				epoch: 3,
				plugins: [{ ...alpha, installedVersion: "1.0.0" }],
				settings: {},
			},
		} as never);
		await expect
			.element(page.getByRole("button", { name: "Remove data" }))
			.toBeVisible();
	});

	it("reports the outcome of an enable with the plugins it starts", async () => {
		outcomes.enable["fixture:alpha"] = { epoch: 4, cascade: ["fixture:gamma"] };
		try {
			render(Page, { data: { epoch: 4, plugins, settings: {} } } as never);
			await expect
				.element(page.getByText("Alpha notes is enabled."))
				.toBeVisible();
			await expect
				.element(page.getByText("Enabling it also starts fixture:gamma."))
				.toBeVisible();
		} finally {
			delete outcomes.enable["fixture:alpha"];
		}
	});

	it("reports the outcome of a disable with the plugins it stops", async () => {
		outcomes.disable["fixture:gamma"] = { epoch: 5, cascade: ["fixture:beta"] };
		try {
			render(Page, { data: { epoch: 5, plugins, settings: {} } } as never);
			await expect
				.element(page.getByText("Gamma reports is disabled."))
				.toBeVisible();
			await expect
				.element(page.getByText("Disabling it also stops fixture:beta."))
				.toBeVisible();
		} finally {
			delete outcomes.disable["fixture:gamma"];
		}
	});

	it("reports a change that starts or stops no other plugin", async () => {
		outcomes.enable["fixture:alpha"] = { epoch: 4, cascade: [] };
		outcomes.disable["fixture:gamma"] = { epoch: 5, cascade: [] };
		try {
			render(Page, { data: { epoch: 5, plugins, settings: {} } } as never);
			await expect
				.element(page.getByText("Alpha notes is enabled."))
				.toBeVisible();
			await expect
				.element(page.getByText("Gamma reports is disabled."))
				.toBeVisible();
			await expect
				.element(page.getByText(/Enabling it also starts/))
				.not.toBeInTheDocument();
			await expect
				.element(page.getByText(/Disabling it also stops/))
				.not.toBeInTheDocument();
		} finally {
			delete outcomes.enable["fixture:alpha"];
			delete outcomes.disable["fixture:gamma"];
		}
	});

	it("asks for the plugin's id before removing its data, and Cancel keeps it", async () => {
		const [alpha] = plugins;
		const screen = await render(WithConfirmations, {
			component: Page,
			data: {
				epoch: 3,
				plugins: [{ ...alpha, installedVersion: "1.0.0" }],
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
					plugins: [{ ...alpha, installedVersion: "1.0.0" }],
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
		const screen = await render(WithConfirmations, {
			component: Page,
			data: {
				epoch: 3,
				plugins: [{ ...alpha, installedVersion: "1.0.0" }],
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
		await expect.poll(() => outcomes.removed.length).toBe(1);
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
		render(Page, { data: { epoch: 3, plugins, settings } } as never);
		await expect
			.element(page.getByRole("textbox", { name: "Greeting" }))
			.toHaveValue("Hallo");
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
		render(Page, { data: { epoch: 3, plugins, settings } } as never);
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
			render(Page, { data: { epoch: 3, plugins, settings } } as never);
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
		render(Page, { data: { epoch: 3, plugins, settings } } as never);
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
