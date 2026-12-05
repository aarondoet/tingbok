import { expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { Temporal } from "#lib/time/temporal.ts";
import Page from "./+page.svelte";

useLocale("en");

const overview = {
	permissions: [
		{
			id: "core:protocol.read",
			owner: "core",
			label: "Read protocols (public version)",
			scope: "Per meeting type",
			rule: "Public or higher on the meeting type",
			impliedBy: {
				direct: ["core:protocol.read-internal"],
				effective: ["core:protocol.edit", "core:protocol.read-internal"],
			},
			implies: { direct: [], effective: [] },
			uses: ["src/lib/remote/session.remote.ts"],
		},
		{
			id: "core:protocol.edit",
			owner: "core",
			label: "Edit protocols",
			scope: "Per meeting type",
			rule: "Editorial or higher on the meeting type",
			impliedBy: { direct: [], effective: [] },
			implies: {
				direct: ["core:protocol.read-internal"],
				effective: ["core:protocol.read", "core:protocol.read-internal"],
			},
			uses: [],
		},
		{
			id: "fixture:notes.export",
			owner: "fixture:notes",
			label: "Export the fixture plugin's notes",
			scope: "Instance-wide",
			rule: "Admins",
			impliedBy: {
				direct: ["core:audit.read"],
				effective: ["core:audit.read"],
			},
			implies: { direct: [], effective: [] },
			uses: [],
		},
	],
	warnings: [
		"fixture:notes implies fixture:notes.export from core:nothing.here, which is not registered. This implication grants nothing.",
	],
	groups: [
		{
			name: "admin",
			lastSeenAt: Temporal.Instant.from("2026-12-04T09:00:00Z"),
			uses: ["Admin group: administration of the instance"],
		},
		{ name: "member", lastSeenAt: undefined, uses: [] },
	],
};

it("lists every permission with its rule, its implications and its uses, and is accessible", async () => {
	const screen = await render(Page, { data: { overview } } as never);
	await expect
		.element(screen.getByRole("heading", { level: 1, name: "Permissions" }))
		.toBeVisible();
	await expect
		.element(screen.getByText("which is not registered", { exact: false }))
		.toBeVisible();
	const table = screen.getByRole("table", {
		name: "Permissions, their rules and implications",
	});
	const rows = table.getByRole("row").elements();
	expect(rows).toHaveLength(4);
	const row = (index: number) => rows[index]!.textContent ?? "";
	expect(row(1)).toContain("Read protocols (public version)");
	expect(row(1)).toContain("Public or higher on the meeting type");
	expect(row(1)).toContain("Direct: core:protocol.read-internal");
	expect(row(1)).toContain(
		"All, including indirect: core:protocol.edit, core:protocol.read-internal",
	);
	expect(row(1)).toContain("src/lib/remote/session.remote.ts");
	expect(row(2)).toContain("None");
	expect(row(2)).toContain("Not checked anywhere yet");
	expect(row(3)).toContain("Declared by fixture:notes");
	expect(row(3)).toContain("Direct: core:audit.read");

	const groups = screen
		.getByRole("table", { name: "Known groups and where they are used" })
		.getByRole("row")
		.elements();
	const group = (index: number) => groups[index]!.textContent ?? "";
	expect(group(1)).toContain("Admin group: administration of the instance");
	expect(group(2)).toContain("Not sent by any sign-in yet");
	expect(group(2)).toContain("Not used");

	await expectNoAxeViolationsInBothThemes(screen.container);
});

it("says so when there are no warnings and no groups yet", async () => {
	const screen = await render(Page, {
		data: { overview: { permissions: [], warnings: [], groups: [] } },
	} as never);
	await expect
		.element(screen.getByRole("heading", { level: 1, name: "Permissions" }))
		.toBeVisible();
	await expect
		.element(screen.getByText("No groups are known yet."))
		.toBeVisible();
	expect(screen.container.querySelector('[role="alert"]')).toBeNull();
});
