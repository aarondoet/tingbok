import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";

// The remote functions as the page calls them: each keyed form has its result and its enhancer.
vi.mock("#lib/remote/plugins.remote.ts", () => {
	const keyed = () => ({
		for: () => ({
			result: undefined,
			pending: 0,
			fields: { allIssues: () => [] },
			enhance: () => ({ method: "POST", action: "?/remote=plugin" }),
			preflight(this: unknown) {
				return this;
			},
		}),
	});
	return { enable: keyed(), disable: keyed(), purge: keyed() };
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
			"Requires fixture:alpha ^1.0.0 fixture:alpha is not installed.",
		],
		dependents: [],
	},
];

describe("the plugin admin page", () => {
	it("lists every plugin with its status as text, and its actions", async () => {
		render(Page, { data: { epoch: 3, plugins } } as never);
		await expect
			.element(page.getByRole("heading", { level: 1, name: "Plugins" }))
			.toBeVisible();
		await expect.element(page.getByText("Cannot run")).toBeVisible();
		await expect.element(page.getByText("Disabled")).toBeVisible();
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

	it("offers the removal of data only for a disabled plugin that was enabled before", async () => {
		const [alpha] = plugins;
		render(Page, {
			data: {
				epoch: 3,
				plugins: [{ ...alpha, installedVersion: "1.0.0" }],
			},
		} as never);
		await expect
			.element(page.getByRole("button", { name: "Remove data" }))
			.toBeVisible();
	});

	it("has no accessibility violations in either theme", async () => {
		render(Page, { data: { epoch: 3, plugins } } as never);
		await expectNoAxeViolationsInBothThemes();
	});

	it("shows the empty state when no plugin is part of the build", async () => {
		render(Page, { data: { epoch: 0, plugins: [] } } as never);
		await expect
			.element(page.getByText("No plugin is part of this build."))
			.toBeVisible();
	});
});
