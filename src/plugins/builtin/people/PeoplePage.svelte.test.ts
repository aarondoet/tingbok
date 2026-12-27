import { defineClient } from "@tingbok/plugin-sdk";
import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import PropsProbe from "../../../../tests/helpers/plugin-client/PropsProbe.svelte";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import WithConfirmations from "../../../../tests/helpers/WithConfirmations.svelte";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { createPeopleFake } from "../../../../tests/helpers/people-fake.ts";
import client from "./client.ts";
import PeoplePage from "./PeoplePage.svelte";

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
	const runtime = new ClientRuntime(plugins as never, fake.call as never);
	const screen = await render(Provide, {
		props: {
			runtime,
			scope: "builtin:people",
			target: WithConfirmations,
			props: { component: PeoplePage },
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
			ui.slot("builtin:people/person.card", PropsProbe);
		}),
	),
];

describe("PeoplePage", () => {
	it("has room for other plugins on the card", async () => {
		const { screen } = await open(createPeopleFake(), withProbe());
		await screen.getByRole("button", { name: /Jane Doe/ }).click();
		await expect
			.element(screen.getByText(JSON.stringify({ personId: "P-1" })))
			.toBeVisible();
	});

	it("lists the people, filters them and has no accessibility violations", async () => {
		const { fake, screen } = await open();
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "People" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: /Jane Doe/ }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: /Gerda Guest/ }))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);

		await screen.getByRole("searchbox").fill("gerda");
		await userEvent.keyboard("{Enter}");
		await expect
			.element(screen.getByRole("button", { name: /Jane Doe/ }))
			.not.toBeInTheDocument();
		await screen.getByRole("searchbox").fill("");
		await userEvent.keyboard("{Enter}");
		await screen
			.getByRole("search")
			.getByRole("combobox", { name: "Kind" })
			.selectOptions("guest");
		await expect
			.element(screen.getByRole("button", { name: /Jane Doe/ }))
			.not.toBeInTheDocument();
		await screen
			.getByRole("search")
			.getByRole("combobox", { name: "Kind" })
			.selectOptions("");
		await screen
			.getByRole("checkbox", { name: "Show archived people" })
			.click();
		expect(fake.named("listPeople").at(-1)!.input.includeArchived).toBe(true);
	});

	it("shows a message without the permission and when loading fails", async () => {
		const fake = createPeopleFake();
		fake.failWith(403);
		const forbidden = await open(fake);
		await expect
			.element(
				forbidden.screen.getByText(
					"You need the permission to see people to use this page.",
				),
			)
			.toBeVisible();
		forbidden.screen.unmount();
		fake.failWith(500);
		const failed = await open(fake);
		await expect
			.element(failed.screen.getByText("The data could not be loaded."))
			.toBeVisible();
	});

	it("shows a person's card without leaking to others, and edits it", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: /Jane Doe/ }).click();
		await expect
			.element(screen.getByRole("heading", { name: "Person P-1" }))
			.toBeVisible();
		await expect.element(screen.getByText("jane@example.org")).toBeVisible();
		await expect.element(screen.getByText("Linked account: u-1")).toBeVisible();
		await expect.element(screen.getByText("Executive (chair)")).toBeVisible();
		await expect.element(screen.getByText("Desk: 12")).toBeVisible();
		await screen.getByRole("button", { name: "Edit" }).click();
		await screen
			.getByRole("region", { name: /^Person P-/ })
			.getByRole("textbox", { name: /Display name/ })
			.fill("Jane Roe");
		await screen.getByRole("button", { name: "Save" }).click();
		await expect
			.element(screen.getByRole("heading", { name: "Person P-1" }))
			.toBeVisible();
		expect(fake.named("updatePerson")[0]!.input).toMatchObject({
			personId: "P-1",
			displayName: "Jane Roe",
		});
		await screen.getByRole("button", { name: "Edit" }).click();
		await screen.getByRole("button", { name: "Cancel" }).click();
		await expect
			.element(screen.getByRole("button", { name: "Edit" }))
			.toBeVisible();
	});

	it("adds a person and hints at a person with the same name", async () => {
		const { fake, screen } = await open();
		const name = screen
			.getByRole("region", { name: "Add person" })
			.getByRole("textbox", { name: /Display name/ });
		await name.fill("Gerda Guest");
		await expect
			.element(
				screen.getByText(
					"A person named Gerda Guest exists (P-2): same person?",
					{ exact: false },
				),
			)
			.toBeVisible();
		await name.fill("Max New");
		await screen.getByRole("button", { name: "Create person" }).click();
		await expect.poll(() => fake.named("createPerson")).toHaveLength(1);
		expect(fake.named("createPerson")[0]!.input).toMatchObject({
			displayName: "Max New",
			kind: "guest",
		});
		await expect
			.element(screen.getByRole("heading", { name: "Person P-3" }))
			.toBeVisible();
	});

	it("reports a refused creation", async () => {
		const { fake, screen } = await open();
		fake.refuseNext("createPerson", { ok: false, error: "handle-taken" });
		await screen
			.getByRole("region", { name: "Add person" })
			.getByRole("textbox", { name: /Display name/ })
			.fill("Clash");
		await screen.getByRole("button", { name: "Create person" }).click();
		await expect
			.element(screen.getByText("The handle @", { exact: false }))
			.toBeVisible();
	});

	it("archives after a confirmation, and restores", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: /Gerda Guest/ }).click();
		await screen.getByRole("button", { name: "Archive" }).click();
		await expect
			.element(screen.getByRole("dialog", { name: "Archive Gerda Guest?" }))
			.toBeVisible();
		await screen.getByRole("button", { name: "Cancel" }).click();
		expect(fake.named("archivePerson")).toHaveLength(0);
		await screen.getByRole("button", { name: "Archive" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Archive" })
			.click();
		await expect
			.element(screen.getByRole("button", { name: "Restore" }))
			.toBeVisible();
		await screen.getByRole("button", { name: "Restore" }).click();
		await expect
			.element(screen.getByRole("button", { name: "Archive" }))
			.toBeVisible();
	});

	it("asks for a reason when a plugin denies the archiving, and records the override", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: /Gerda Guest/ }).click();
		fake.refuseNext("archivePerson", {
			ok: false,
			error: "archive-denied",
			reasons: ["owns open todos"],
		});
		await screen.getByRole("button", { name: "Archive" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Archive" })
			.click();
		await expect
			.element(
				screen.getByRole("dialog", { name: "Archive Gerda Guest anyway?" }),
			)
			.toBeVisible();
		await expect
			.element(screen.getByText("owns open todos", { exact: false }))
			.toBeVisible();
		await screen.getByRole("textbox", { name: /Reason/ }).fill("left the club");
		await screen.getByRole("button", { name: "Archive anyway" }).click();
		await expect.poll(() => fake.named("archivePerson")).toHaveLength(2);
		expect(fake.named("archivePerson")[1]!.input.overrideReason).toBe(
			"left the club",
		);
	});

	it("keeps the denied person when the override is cancelled, and reports another refusal", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: /Gerda Guest/ }).click();
		fake.refuseNext("archivePerson", {
			ok: false,
			error: "archive-denied",
			reasons: ["x"],
		});
		await screen.getByRole("button", { name: "Archive" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Archive" })
			.click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Cancel" })
			.click();
		expect(fake.named("archivePerson")).toHaveLength(1);
		fake.refuseNext("archivePerson", { ok: false, error: "not-found" });
		await screen.getByRole("button", { name: "Archive" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Archive" })
			.click();
		await expect
			.element(screen.getByText("This person or group does not exist."))
			.toBeVisible();
	});

	it("merges into the chosen person after a confirmation", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: /Gerda Guest/ }).click();
		await screen.getByRole("button", { name: "Merge into…" }).click();
		const dialog = screen.getByRole("dialog", {
			name: "Merge Gerda Guest into another person?",
		});
		await expect.element(dialog).toBeVisible();
		await dialog.getByRole("combobox").fill("jane");
		await screen.getByRole("option", { name: /Jane Doe/ }).click();
		await dialog.getByRole("button", { name: "Merge" }).click();
		await expect.poll(() => fake.named("mergePeople")).toHaveLength(1);
		expect(fake.named("mergePeople")[0]!.input).toEqual({
			fromPersonId: "P-2",
			intoPersonId: "P-1",
		});
		await expect
			.element(screen.getByRole("heading", { name: "Person P-1" }))
			.toBeVisible();
	});

	it("does nothing when a merge or a link is confirmed without a choice", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: /Gerda Guest/ }).click();
		await screen.getByRole("button", { name: "Merge into…" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Merge" })
			.click();
		await screen.getByRole("button", { name: "Link to account…" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Link account" })
			.click();
		expect(fake.named("mergePeople")).toHaveLength(0);
		expect(fake.named("linkPerson")).toHaveLength(0);
	});

	it("links a guest to an account, and offers no link for a member", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: /Jane Doe/ }).click();
		await expect
			.element(screen.getByRole("button", { name: "Link to account…" }))
			.not.toBeInTheDocument();
		await screen.getByRole("button", { name: /Gerda Guest/ }).click();
		await screen.getByRole("button", { name: "Link to account…" }).click();
		const dialog = screen.getByRole("dialog", {
			name: "Link Gerda Guest to an account?",
		});
		await dialog.getByRole("combobox").fill("zoe");
		await screen.getByRole("option", { name: /Zoe Account/ }).click();
		await dialog.getByRole("button", { name: "Link account" }).click();
		await expect.poll(() => fake.named("linkPerson")).toHaveLength(1);
		expect(fake.named("linkPerson")[0]!.input).toEqual({
			personId: "P-2",
			userId: "u-9",
		});
		await expect.element(screen.getByText("Linked account: u-9")).toBeVisible();
	});

	it("forgets a person only after the name is typed, and then shows a placeholder", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: /Gerda Guest/ }).click();
		await screen.getByRole("button", { name: "Forget" }).click();
		const dialog = screen.getByRole("dialog", { name: "Forget Gerda Guest?" });
		const confirm = dialog.getByRole("button", { name: "Forget person" });
		await expect.element(confirm).toBeDisabled();
		await dialog.getByRole("textbox").fill("Gerda Guest");
		await confirm.click();
		await expect.poll(() => fake.named("forgetPerson")).toHaveLength(1);
		await expect
			.element(screen.getByText("Forgotten person").first())
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: "Edit" }))
			.not.toBeInTheDocument();
		await expect
			.element(screen.getByRole("button", { name: "Forget" }))
			.not.toBeInTheDocument();
	});

	it("shows a reader the list, the groups and the open fields, and nothing to change", async () => {
		const { screen } = await open(
			createPeopleFake({
				manages: false,
				fields: [
					{
						key: "example:phone/phone",
						label: "Phone",
						type: "text",
						options: [],
						value: "030 1234",
					},
				],
			}),
		);
		await screen.getByRole("button", { name: /Gerda Guest/ }).click();
		await expect
			.element(screen.getByRole("region", { name: "Person P-2" }))
			.toBeVisible();
		await screen.getByRole("button", { name: /Jane Doe/ }).click();
		const card = screen.getByRole("region", { name: "Person P-1" });
		await expect.element(card.getByText("@jane")).toBeVisible();
		await expect.element(card.getByText("Executive (chair)")).toBeVisible();
		await expect.element(card.getByText("Phone")).toBeVisible();
		await expect.element(card.getByText("030 1234")).toBeVisible();
		expect(card.element().querySelectorAll("button")).toHaveLength(0);
		for (const hidden of ["Email", "Note", "Linked account", "Desk"]) {
			expect(card.element().textContent).not.toContain(hidden);
		}
		await expect
			.element(screen.getByRole("region", { name: "Add person" }))
			.not.toBeInTheDocument();
		expect(screen.container.textContent).not.toContain("CSV");
		await expectNoAxeViolations(screen.container);
	});

	it("shows a reader a card without open fields", async () => {
		const { screen } = await open(createPeopleFake({ manages: false }));
		await screen.getByRole("button", { name: /Jane Doe/ }).click();
		const card = screen.getByRole("region", { name: "Person P-1" });
		await expect.element(card.getByText("Executive (chair)")).toBeVisible();
		expect(card.element().querySelector("dl")).toBeNull();
	});

	it("shows and edits the fields of plugins by their type", async () => {
		const field = (
			id: string,
			type: "text" | "multiline" | "date" | "choice",
			value: string,
		) => ({
			key: `example:phone/${id}`,
			label: id,
			type,
			options:
				type === "choice"
					? [
							{ value: "s", label: "Small" },
							{ value: "l", label: "Large" },
						]
					: [],
			value,
		});
		const fake = createPeopleFake({
			fields: [
				{ ...field("Phone", "text", ""), hint: "With the area code" },
				field("Address", "multiline", "Main St 1"),
				field("Joined", "date", "2026-03-01"),
				field("Left", "date", ""),
				field("Shirt", "choice", "s"),
			],
		});
		const { screen } = await open(fake);
		await screen.getByRole("button", { name: /Jane Doe/ }).click();
		const card = screen.getByRole("region", { name: "Person P-1" });
		await expect.element(card.getByText("Main St 1")).toBeVisible();
		await expect.element(card.getByText("Small")).toBeVisible();

		await card.getByRole("button", { name: "Edit" }).click();
		await expect.element(card.getByText("With the area code")).toBeVisible();
		await card.getByRole("textbox", { name: "Phone" }).fill("030 1234");
		await card.getByRole("textbox", { name: "Address" }).fill("Main St 2");
		await card.getByRole("combobox", { name: "Shirt" }).selectOptions("Large");
		await card.getByRole("textbox", { name: "Joined" }).fill("");
		await card.getByRole("textbox", { name: "Left" }).fill("2026-04-02");
		await userEvent.keyboard("{Tab}");
		await expectNoAxeViolations(screen.container);
		await card.getByRole("button", { name: "Save" }).click();
		await expect.poll(() => fake.named("updatePerson")).toHaveLength(1);
		expect(fake.named("updatePerson")[0]!.input.fields).toEqual({
			"example:phone/Phone": "030 1234",
			"example:phone/Address": "Main St 2",
			"example:phone/Joined": "",
			"example:phone/Left": "2026-04-02",
			"example:phone/Shirt": "l",
		});
		await expect.element(card.getByText("Large")).toBeVisible();
	});

	it("goes on with a reason when a plugin objects to merging or forgetting", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: /Gerda Guest/ }).click();
		const goOn = async (title: string, confirm: string) => {
			const dialog = screen.getByRole("dialog", { name: title });
			await expect
				.element(dialog.getByText("on the payroll", { exact: false }))
				.toBeVisible();
			await dialog.getByRole("textbox").fill("agreed");
			await dialog.getByRole("button", { name: confirm }).click();
		};
		const denied = (error: string) => ({
			ok: false,
			error,
			reasons: ["on the payroll"],
		});

		fake.refuseNext("forgetPerson", denied("forget-denied"));
		await screen.getByRole("button", { name: "Forget" }).click();
		const forget = screen.getByRole("dialog", { name: "Forget Gerda Guest?" });
		await forget.getByRole("textbox").fill("Gerda Guest");
		await forget.getByRole("button", { name: "Forget person" }).click();
		await expect
			.element(
				screen.getByRole("dialog", { name: "Forget Gerda Guest anyway?" }),
			)
			.toBeVisible();
		await screen.getByRole("button", { name: "Cancel" }).click();
		expect(fake.named("forgetPerson")).toHaveLength(1);

		fake.refuseNext("mergePeople", denied("merge-denied"));
		await screen.getByRole("button", { name: "Merge into…" }).click();
		const merge = screen.getByRole("dialog", {
			name: "Merge Gerda Guest into another person?",
		});
		await merge.getByRole("combobox").fill("jane");
		await screen.getByRole("option", { name: /Jane Doe/ }).click();
		await merge.getByRole("button", { name: "Merge" }).click();
		await goOn("Merge Gerda Guest anyway?", "Merge anyway");
		await expect.poll(() => fake.named("mergePeople")).toHaveLength(2);
		expect(fake.named("mergePeople")[1]!.input).toEqual({
			fromPersonId: "P-2",
			intoPersonId: "P-1",
			overrideReason: "agreed",
		});
		await expect
			.element(screen.getByRole("heading", { name: "Person P-1" }))
			.toBeVisible();
	});

	it("lists a group without a role by its name", async () => {
		const fake = createPeopleFake();
		fake.groups[0]!.members[0]!.role = null;
		const { screen } = await open(fake);
		await screen.getByRole("button", { name: /Jane Doe/ }).click();
		await expect
			.element(screen.getByText("Executive", { exact: true }))
			.toBeVisible();
	});

	it("shows no card for a person that is gone", async () => {
		const { fake, screen } = await open();
		fake.refuseNext("getPerson", null);
		await screen.getByRole("button", { name: /Gerda Guest/ }).click();
		await expect
			.element(screen.getByRole("heading", { name: "Person P-2" }))
			.not.toBeInTheDocument();
	});

	it("creates a contact with every field, and shows the note of a similar person", async () => {
		const { fake, screen } = await open();
		const form = screen.getByRole("region", { name: "Add person" });
		const name = form.getByRole("textbox", { name: /Display name/ });
		await name.fill("Gerda Guest");
		await expect
			.element(screen.getByText("likes cake", { exact: false }))
			.toBeVisible();
		await name.fill("");
		await name.fill("Carl Contact");
		await form.getByRole("combobox", { name: "Kind" }).selectOptions("contact");
		await form.getByRole("textbox", { name: /Handle/ }).fill("carl");
		await form.getByRole("textbox", { name: /Email/ }).fill("carl@example.org");
		await form.getByRole("textbox", { name: /Note/ }).fill("met at the fair");
		await form.getByRole("button", { name: "Create person" }).click();
		await expect.poll(() => fake.named("createPerson")).toHaveLength(1);
		expect(fake.named("createPerson")[0]!.input).toEqual({
			displayName: "Carl Contact",
			kind: "contact",
			handle: "carl",
			email: "carl@example.org",
			note: "met at the fair",
		});
	});

	it("ignores the answer of an outdated similar-name check", async () => {
		const { fake, screen } = await open();
		let release: (value: unknown) => void = () => {};
		fake.refuseNext(
			"similarPeople",
			new Promise((resolve) => (release = resolve)),
		);
		const name = screen
			.getByRole("region", { name: "Add person" })
			.getByRole("textbox", { name: /Display name/ });
		await name.fill("Stale");
		await name.fill("Gerda Guest");
		await expect
			.element(screen.getByText("(P-2)", { exact: false }))
			.toBeVisible();
		release([
			{
				personId: "P-7",
				displayName: "Stale",
				kind: "guest",
				archived: false,
				forgotten: false,
			},
		]);
		await expect
			.element(screen.getByText("(P-7)", { exact: false }))
			.not.toBeInTheDocument();
	});

	it("edits every field, clears optional ones, and stays in the form when refused", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: /Jane Doe/ }).click();
		await screen.getByRole("button", { name: "Edit" }).click();
		const card = screen.getByRole("region", { name: /^Person P-/ });
		await card
			.getByRole("textbox", { name: /Email/ })
			.fill("jane2@example.org");
		await card.getByRole("textbox", { name: /Language/ }).fill("");
		await card.getByRole("textbox", { name: /Note/ }).fill("");
		await card.getByRole("checkbox", { name: /Send reminders/ }).click();
		fake.refuseNext("updatePerson", { ok: false, error: "not-found" });
		await screen.getByRole("button", { name: "Save" }).click();
		await expect
			.element(screen.getByRole("button", { name: "Save" }))
			.toBeVisible();
		await screen.getByRole("button", { name: "Save" }).click();
		await expect.poll(() => fake.named("updatePerson")).toHaveLength(2);
		expect(fake.named("updatePerson")[1]!.input).toMatchObject({
			email: "jane2@example.org",
			locale: null,
			note: null,
			reminders: false,
		});
	});

	it("opens the edit form of a person without optional fields, and saves it empty", async () => {
		const fake = createPeopleFake();
		fake.people[1]!.note = null;
		const { screen } = await open(fake);
		const name = screen
			.getByRole("region", { name: "Add person" })
			.getByRole("textbox", { name: /Display name/ });
		await name.fill("Gerda Guest");
		await expect
			.element(screen.getByText("(P-2)", { exact: false }))
			.toBeVisible();
		await screen.getByRole("button", { name: /Gerda Guest/ }).click();
		await screen.getByRole("button", { name: "Edit" }).click();
		const email = screen
			.getByRole("region", { name: /^Person P-/ })
			.getByRole("textbox", { name: /Email/ });
		await expect.element(email).toHaveValue("");
		await screen.getByRole("button", { name: "Save" }).click();
		await expect.poll(() => fake.named("updatePerson")).toHaveLength(1);
		expect(fake.named("updatePerson")[0]!.input).toMatchObject({
			email: null,
			note: null,
		});
	});

	it("does nothing when a merge, a link or a forget is cancelled", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: /Gerda Guest/ }).click();
		for (const [open, button] of [
			["Merge into…", "Merge"],
			["Link to account…", "Link account"],
			["Forget", "Forget person"],
		] as const) {
			await screen.getByRole("button", { name: open }).click();
			await screen
				.getByRole("dialog")
				.getByRole("button", { name: "Cancel" })
				.click();
			void button;
		}
		expect(fake.named("mergePeople")).toHaveLength(0);
		expect(fake.named("linkPerson")).toHaveLength(0);
		expect(fake.named("forgetPerson")).toHaveLength(0);
	});

	it("offers an account without a user name by its email, and an archive denial without reasons", async () => {
		const { fake, screen } = await open();
		await screen.getByRole("button", { name: /Gerda Guest/ }).click();
		fake.refuseNext("searchAccounts", [
			{ id: "u-8", name: "Nora", email: "nora@example.org" },
		]);
		await screen.getByRole("button", { name: "Link to account…" }).click();
		await screen.getByRole("dialog").getByRole("combobox").fill("nora");
		await screen
			.getByRole("option", { name: "Nora (nora@example.org)" })
			.click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Link account" })
			.click();
		await expect.poll(() => fake.named("linkPerson")).toHaveLength(1);
		fake.refuseNext("archivePerson", { ok: false, error: "archive-denied" });
		await screen.getByRole("button", { name: "Archive" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Archive" })
			.click();
		await expect
			.element(
				screen.getByRole("dialog", { name: "Archive Gerda Guest anyway?" }),
			)
			.toBeVisible();
	});
});
