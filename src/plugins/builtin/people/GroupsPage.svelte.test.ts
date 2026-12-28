import { defineClient } from "@tingbok/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { createPeopleFake } from "../../../../tests/helpers/people-fake.ts";
import PropsProbe from "../../../../tests/helpers/plugin-client/PropsProbe.svelte";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import WithConfirmations from "../../../../tests/helpers/WithConfirmations.svelte";
import client from "./client.ts";
import GroupsPage from "./GroupsPage.svelte";

vi.mock("./i18n.gen.js", async () => {
	const { englishMessages } =
		await import("../../../../tests/helpers/plugin-samples.ts");
	const { default: texts } = await import("./messages/en.json");
	return englishMessages(texts);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

async function open(fake = createPeopleFake(), plugins: object[] = []) {
	const screen = await render(Provide, {
		props: {
			runtime: new ClientRuntime(plugins as never, fake.call as never),
			scope: "builtin:people",
			target: WithConfirmations,
			props: { component: GroupsPage },
		},
	});
	return { fake, screen };
}

const enabled = (id: string, entry: unknown) => ({
	id,
	version: "0.1.0",
	manifest: { id, version: "0.1.0" },
	entry,
});
/** The people plugin with one that shows the props of its slot. */
const withProbe = () => [
	enabled("builtin:people", client),
	enabled(
		"example:extension",
		defineClient(({ ui }) => {
			ui.slot("builtin:people/people-group.card", PropsProbe);
		}),
	),
];

describe("GroupsPage", () => {
	it("has room for other plugins on the card", async () => {
		const { screen } = await open(createPeopleFake(), withProbe());
		await screen.getByRole("button", { name: /Open Executive/ }).click();
		await expect
			.element(screen.getByText(JSON.stringify({ groupId: "g-1" })))
			.toBeVisible();
	});

	it("lists the groups and has no accessibility violations", async () => {
		const { screen } = await open();
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "People groups" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: "Open Executive" }))
			.toBeVisible();
		await expect.element(screen.getByText("@executive")).toBeVisible();
		await expectNoAxeViolations(screen.container);
	});

	it("says that a new group needs a handle, and not that it is optional", async () => {
		const { screen } = await open();
		await expect
			.element(screen.getByRole("textbox", { name: /Handle/ }))
			.toHaveAccessibleDescription(
				"Used for @mentions and cannot be changed later.",
			);
	});

	it("shows a message when loading fails", async () => {
		const fake = createPeopleFake();
		fake.failWith(500);
		const { screen } = await open(fake);
		await expect
			.element(screen.getByText("The data could not be loaded."))
			.toBeVisible();
	});

	it("opens a group without a description", async () => {
		const { fake, screen } = await open();
		fake.groups[0]!.description = "";
		await screen.getByRole("button", { name: "Open Executive" }).click();
		await expect
			.element(screen.getByRole("heading", { name: "Members" }))
			.toBeVisible();
		await expect.element(screen.getByText("The board")).not.toBeInTheDocument();
	});

	it("shows no editor for a group that is gone", async () => {
		const { fake, screen } = await open();
		fake.refuseNext("getGroup", null);
		await screen.getByRole("button", { name: "Open Executive" }).click();
		await expect
			.element(screen.getByRole("heading", { name: "Members" }))
			.not.toBeInTheDocument();
	});

	it("opens a group with its members and roles", async () => {
		const { screen } = await open();
		await screen.getByRole("button", { name: "Open Executive" }).click();
		await expect
			.element(screen.getByRole("heading", { name: "Executive" }))
			.toBeVisible();
		await expect.element(screen.getByText("The board")).toBeVisible();
		await expect.element(screen.getByText("Jane Doe")).toBeVisible();
		await expect
			.element(screen.getByRole("textbox", { name: "Role of Jane Doe" }))
			.toHaveValue("chair");
	});

	it("creates a group, and reports a refusal", async () => {
		const { fake, screen } = await open();
		const form = screen.getByRole("region", { name: "Add group" });
		fake.refuseNext("createGroup", { ok: false, error: "handle-taken" });
		await form.getByRole("textbox", { name: /Display name/ }).fill("Cashiers");
		await form.getByRole("textbox", { name: /Handle/ }).fill("Cash");
		await form.getByRole("button", { name: "Add group" }).click();
		await expect
			.element(
				screen.getByText("The handle @cash is already used", { exact: false }),
			)
			.toBeVisible();
		await form.getByRole("textbox", { name: /Description/ }).fill("Money");
		await form.getByRole("button", { name: "Add group" }).click();
		await expect.poll(() => fake.named("createGroup")).toHaveLength(2);
		await expect
			.element(screen.getByRole("heading", { name: "Cashiers" }))
			.toBeVisible();
		await expect
			.element(screen.getByText("This group has no members."))
			.toBeVisible();
	});

	it("adds, re-roles and removes members, then saves them in order", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: "Open Executive" }).click();
		await screen
			.getByRole("textbox", { name: "Role of Jane Doe" })
			.fill("deputy");
		await screen.getByRole("combobox", { name: "Add members" }).fill("gerda");
		await screen.getByRole("option", { name: /Gerda Guest/ }).click();
		await expect.element(screen.getByText("Role of Gerda Guest")).toBeVisible();
		// Removing someone just picked takes them out of the picker too; picking again brings them back.
		await screen
			.getByRole("list")
			.getByRole("button", { name: "Remove Gerda Guest" })
			.click();
		await expect
			.element(screen.getByText("Role of Gerda Guest"))
			.not.toBeInTheDocument();
		await screen.getByRole("combobox", { name: "Add members" }).fill("gerda");
		await screen.getByRole("option", { name: /Gerda Guest/ }).click();
		await expect
			.element(
				screen.getByRole("textbox", { name: "Vote weight of Gerda Guest" }),
			)
			.toHaveValue("");
		await userEvent.keyboard("{Escape}");
		await screen.getByRole("button", { name: "Save members" }).click();
		await expect.poll(() => fake.named("setGroupMembers")).toHaveLength(1);
		expect(fake.named("setGroupMembers")[0]!.input.members).toEqual([
			{ personId: "P-1", role: "deputy", weight: 3 },
			{ personId: "P-2" },
		]);
		await screen
			.getByRole("textbox", { name: "Vote weight of Gerda Guest" })
			.fill(" 125 ");
		await screen
			.getByRole("textbox", { name: "Vote weight of Jane Doe" })
			.fill("");
		await screen.getByRole("button", { name: "Save members" }).click();
		await expect.poll(() => fake.named("setGroupMembers")).toHaveLength(2);
		expect(fake.named("setGroupMembers")[1]!.input.members).toEqual([
			{ personId: "P-1", role: "deputy" },
			{ personId: "P-2", weight: 125 },
		]);
		await screen.getByRole("button", { name: "Remove Jane Doe" }).click();
		await expect
			.element(screen.getByRole("textbox", { name: "Role of Jane Doe" }))
			.not.toBeInTheDocument();
		await screen.getByRole("button", { name: "Save members" }).click();
		await expect.poll(() => fake.named("setGroupMembers")).toHaveLength(3);
		expect(fake.named("setGroupMembers")[2]!.input.members).toEqual([
			{ personId: "P-2", weight: 125 },
		]);
	});

	it("keeps the editor when saving is refused", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: "Open Executive" }).click();
		fake.refuseNext("setGroupMembers", {
			ok: false,
			error: "group-member-unknown",
		});
		await screen.getByRole("button", { name: "Save members" }).click();
		await expect
			.element(screen.getByText("A member of this group does not exist."))
			.toBeVisible();
	});

	it("archives after a confirmation and restores without one", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: "Open Executive" }).click();
		await screen.getByRole("button", { name: "Archive group" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Cancel" })
			.click();
		expect(fake.named("setGroupArchived")).toHaveLength(0);
		await screen.getByRole("button", { name: "Archive group" }).click();
		await screen
			.getByRole("dialog", { name: "Archive the group Executive?" })
			.getByRole("button", { name: "Archive group" })
			.click();
		await expect
			.element(screen.getByRole("button", { name: "Restore group" }))
			.toBeVisible();
		await expect.element(screen.getByText("Archived").first()).toBeVisible();
		await screen.getByRole("button", { name: "Restore group" }).click();
		await expect
			.element(screen.getByRole("button", { name: "Archive group" }))
			.toBeVisible();
		expect(
			fake.named("setGroupArchived").map((call) => call.input.archived),
		).toEqual([true, false]);
	});

	it("reloads the list and the open group after an import", async () => {
		const { fake, screen } = await open();
		const choose = async () => {
			await userEvent.upload(
				screen.getByLabelText("Choose a CSV file to check"),
				new File(["group,name\nboard,Ida"], "m.csv", { type: "text/csv" }),
			);
			await screen.getByRole("button", { name: "Import", exact: true }).click();
		};
		await choose();
		await expect.poll(() => fake.named("listGroups")).toHaveLength(2);
		expect(fake.named("getGroup")).toHaveLength(0);
		await screen.getByRole("button", { name: "Open Executive" }).click();
		await choose();
		await expect.poll(() => fake.named("getGroup")).toHaveLength(2);
	});
});
