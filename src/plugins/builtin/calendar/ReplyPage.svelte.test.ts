import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { mountPluginComponent } from "../../../../tests/helpers/plugin-client/mount.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import client from "./client.ts";
import ReplyPage from "./ReplyPage.svelte";
import { without } from "./payload.ts";
import type { InvitationPageData } from "./types.ts";

vi.mock("./i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: messages } = await import("./messages/english.ts");
	return englishSamples(messages);
});
beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

const OPEN: InvitationPageData = {
	differing: [],
	state: "open",
	title: "Dinner",
	when: "1 February 2027, 18:00 (Europe/Berlin)",
	name: "Gus",
	attendees: [
		{ id: "a-1", name: "Gus" },
		{ id: "a-2", name: "Ben Example", reply: "declined" },
	],
};
const mount = async (
	params: Record<string, string>,
	output?: InvitationPageData,
) =>
	(
		await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: ReplyPage,
			props: { data: { params, ...(output === undefined ? {} : { output }) } },
			answers: {},
		})
	).screen;

describe("the page of an invitation's link", () => {
	it("shows the event with everybody's answers, and chooses the answer of the link without sending it", async () => {
		const screen = await mount(
			{ token: "t-1", reply: "accepted" },
			{
				...OPEN,
				location: "Canteen",
				url: "https://example.org/dinner",
				description: "Bring bread",
			},
		);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Dinner" }))
			.toBeVisible();
		for (const text of [
			"1 February 2027, 18:00 (Europe/Berlin)",
			"Where: Canteen",
			"Bring bread",
			"For Gus",
		]) {
			await expect.element(screen.getByText(text)).toBeVisible();
		}
		await expect
			.element(screen.getByRole("link", { name: "https://example.org/dinner" }))
			.toBeVisible();
		const attendees = screen.getByRole("list", { name: "Attendees of Dinner" });
		await expect.element(attendees).toBeVisible();
		expect(
			[...attendees.element().children].map((item) =>
				item.textContent.trim().replace(/\s+/g, " "),
			),
		).toEqual(["Gus No answer yet", "Ben Example Declined"]);
		await expect
			.element(screen.getByRole("radio", { name: "Accept" }))
			.toBeChecked();

		// A plain form, so it works without JavaScript.
		const form = screen.container.querySelector("form")!;
		expect(form.method).toBe("post");
		expect(new URL(form.action).pathname).toBe(
			"/api/v1/plugins/builtin/calendar/reply",
		);
		await screen.getByRole("radio", { name: "Decline" }).click();
		expect(Object.fromEntries(new FormData(form))).toEqual({
			token: "t-1",
			reply: "declined",
		});
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});
	});

	it("says that an answer was saved and shows the stored one", async () => {
		const screen = await mount(
			{ token: "t-1", done: "1" },
			{ ...OPEN, reply: "tentative" },
		);
		await expect
			.element(screen.getByText("Your answer was saved."))
			.toBeVisible();
		await expect
			.element(screen.getByRole("radio", { name: "Maybe" }))
			.toBeChecked();
	});

	it("says how a series repeats, and which of its dates differ", async () => {
		const screen = await mount(
			{ token: "t-1" },
			{
				...OPEN,
				repeats: "Every week on Monday",
				differing: ["8 February 2027: does not take place"],
			},
		);
		await expect
			.element(screen.getByText("Repeats: Every week on Monday"))
			.toBeVisible();
		await expect
			.element(screen.getByText("8 February 2027: does not take place"))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("chooses nothing for somebody who has not answered", async () => {
		const screen = await mount({ token: "t-1" }, OPEN);
		for (const name of ["Accept", "Maybe", "Decline"]) {
			await expect
				.element(screen.getByRole("radio", { name }))
				.not.toBeChecked();
		}
	});

	it("takes no answer for an event that is over", async () => {
		// A series without a date to come has no next one.
		const ended = without(OPEN, "when");
		const screen = await mount({ token: "t-1" }, { ...ended, state: "over" });
		await expect
			.element(screen.getByText(/This event is over or was cancelled/))
			.toBeVisible();
		expect(screen.getByRole("button").query()).toBeNull();
	});

	it.each([
		["a wrong link", { token: "x" }, { state: "gone", attendees: [] } as const],
		["no token at all", {}, undefined],
	])(
		"says that there is no invitation behind %s",
		async (_name, params, output) => {
			const screen = await mount(
				params as Record<string, string>,
				output as InvitationPageData | undefined,
			);
			await expect
				.element(screen.getByRole("heading", { level: 1, name: "Invitation" }))
				.toBeVisible();
			await expect
				.element(screen.getByText(/This link leads to no invitation/))
				.toBeVisible();
			await expectNoAxeViolationsInBothThemes(screen.container);
		},
	);
});
