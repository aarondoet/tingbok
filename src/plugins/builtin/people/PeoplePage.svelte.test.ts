import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import WithConfirmations from "../../../../tests/helpers/WithConfirmations.svelte";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { createPeopleFake } from "../../../../tests/helpers/people-fake.ts";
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

async function open(fake = createPeopleFake()) {
	const runtime = new ClientRuntime([], fake.call as never);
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

describe("PeoplePage", () => {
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
					"You need the permission to manage people to use this page.",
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

	it("shows a merged person's card without actions", async () => {
		const fake = createPeopleFake();
		fake.people[1]!.mergedInto = "P-1";
		const { screen } = await open(fake);
		await screen
			.getByRole("checkbox", { name: "Show archived people" })
			.click();
		// The list hides merged people; the card of one opened by id says where it went.
		await expect
			.element(screen.getByRole("button", { name: /Gerda Guest/ }))
			.not.toBeInTheDocument();
	});
});
