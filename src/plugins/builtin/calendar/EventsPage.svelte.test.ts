import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import {
	type Answers,
	mountPluginComponent,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { refusal } from "../../../../tests/helpers/plugin-client/refusal.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import client from "./client.ts";
import EventsPage from "./EventsPage.svelte";
import { m } from "./i18n.gen.js";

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

const dinner = {
	id: "a-1",
	sourceKey: "builtin:calendar/event:1",
	title: "Dinner",
	start: "2027-02-01T18:00:00",
	allDay: false,
	location: "Canteen",
	attendees: [
		{ id: "a-1", name: "Ana Example" },
		{ id: "a-2", name: "Gus", reply: "accepted" },
	],
};
const LISTS = {
	invited: [
		dinner,
		{
			...dinner,
			id: "a-3",
			title: "Trip",
			start: "2027-02-03",
			allDay: true,
			location: undefined,
			reply: "tentative",
		},
	],
	created: [
		{ ...dinner, title: "Party", calendarName: "Work" },
		{
			...dinner,
			sourceKey: "builtin:calendar/event:2",
			title: "Alone",
			location: undefined,
			attendees: [],
		},
	],
};
const mount = (answers: Answers = {}) =>
	mountPluginComponent({
		pluginId: "builtin:calendar",
		entry: client,
		target: EventsPage,
		answers: {
			calendars: () => [
				{
					id: "work",
					displayName: "Work",
					scope: "user",
					push: true,
					isDefault: true,
				},
			],
			invitations: () => LISTS,
			...answers,
		},
	});

describe("the page of events", () => {
	it("lists the invitations and the own events, and stores an answer", async () => {
		const reply = vi.fn(() => ({}));
		const { screen, call } = await mount({ reply });
		const answer = screen.getByRole("combobox", {
			name: "Your answer to Dinner",
		});
		await expect.element(answer).toHaveValue("");
		await expect
			.element(screen.getByRole("combobox", { name: "Your answer to Trip" }))
			.toHaveValue("tentative");
		const attendees = screen.getByRole("list", { name: "Attendees of Party" });
		await expect.element(attendees).toBeVisible();
		expect(
			[...attendees.element().children].map((item) =>
				item.textContent.trim().replace(/\s+/g, " "),
			),
		).toEqual(["Ana Example No answer yet", "Gus Accepted"]);
		await expect
			.element(screen.getByText("In the calendar Work"))
			.toBeVisible();
		await expect
			.element(screen.getByText("Its calendar is no longer connected."))
			.toBeVisible();
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});

		await answer.selectOptions("Accept");
		await expect
			.element(screen.getByText("Your answer was saved."))
			.toBeVisible();
		expect(reply).toHaveBeenCalledWith({ id: "a-1", reply: "accepted" });
		expect(
			call.mock.calls.filter(([, name]) => name === "invitations"),
		).toHaveLength(2);
	});

	it("says why an answer is refused, and reads the lists again", async () => {
		let lists = LISTS as object;
		const { screen } = await mount({
			invitations: () => lists,
			reply: () => {
				lists = { invited: [], created: [] };
				throw refusal(m.error_invitation_over());
			},
		});
		await screen
			.getByRole("combobox", { name: "Your answer to Dinner" })
			.selectOptions("Decline");
		await expect
			.element(screen.getByText("This invitation can no longer be answered."))
			.toBeVisible();
		await expect
			.element(screen.getByText("No event invites you at the moment."))
			.toBeVisible();
		await expect
			.element(screen.getByText("You have created no upcoming events."))
			.toBeVisible();
	});

	it("shows a new event in the list", async () => {
		const { screen, call } = await mount({
			createEvent: () => ({ href: "/x" }),
		});
		await expect
			.element(screen.getByRole("combobox", { name: "Your answer to Dinner" }))
			.toBeVisible();
		await screen
			.getByRole("textbox", { name: "Title", exact: true })
			.fill("Lunch");
		await screen.getByRole("button", { name: "Create event" }).click();
		await vi.waitFor(() =>
			expect(
				call.mock.calls.filter(([, name]) => name === "invitations"),
			).toHaveLength(2),
		);
	});

	const NEXT = { at: "2027-02-01T18:00:00", start: "2027-02-01T18:00:00" };
	const own = {
		title: "Party",
		start: "2027-02-01T18:00:00",
		allDay: false,
		revision: "r-1",
		dates: [] as (typeof NEXT)[],
		attendees: [],
	};
	const listed = (call: { mock: { calls: unknown[][] } }) =>
		call.mock.calls.filter(([, name]) => name === "invitations").length;

	it("changes an own event in a dialog, and lists it again", async () => {
		const { screen, call } = await mount({
			ownEvent: () => own,
			changeEvent: () => ({}),
		});
		const change = screen.getByRole("button", { name: "Change event: Party" });
		await change.click();
		const dialog = screen.getByRole("dialog", { name: "Change “Party”" });
		await expect.element(dialog).toBeVisible();
		await dialog.getByRole("button", { name: "Close" }).click();
		await expect.element(change).toHaveFocus();
		expect(listed(call)).toBe(1);

		await change.click();
		await dialog.getByRole("button", { name: "Save changes" }).click();
		await expect
			.element(screen.getByText("The event was changed."))
			.toBeVisible();
		await vi.waitFor(() => expect(listed(call)).toBe(2));
	});

	it("opens a series at its next date", async () => {
		const ownEvent = vi.fn(() => ({ ...own, dates: [NEXT] }));
		const series = { ...LISTS.created[0]!, repeats: "Every week on Monday" };
		const { screen } = await mount({
			ownEvent,
			invitations: () => ({
				invited: [{ ...dinner, repeats: "Every day" }],
				created: [series],
			}),
		});
		await expect
			.element(screen.getByText("Repeats: Every week on Monday"))
			.toBeVisible();
		await expect.element(screen.getByText("Repeats: Every day")).toBeVisible();
		await screen.getByRole("button", { name: "Change event: Party" }).click();
		await expect
			.element(screen.getByRole("combobox", { name: "Which dates?" }))
			.toHaveValue("this");
		expect(ownEvent.mock.calls).toEqual([
			[{ sourceKey: "builtin:calendar/event:1" }],
			[
				{
					sourceKey: "builtin:calendar/event:1",
					scope: "this",
					at: NEXT.at,
				},
			],
		]);
	});

	it("cancels an own event after a question", async () => {
		const cancelEvent = vi.fn(() => ({}));
		const { screen, call } = await mount({
			ownEvent: () => ({ ...own, dates: [NEXT] }),
			cancelEvent,
		});
		const cancel = screen.getByRole("button", { name: "Cancel event: Party" });
		await cancel.click();
		await screen.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect
			.element(screen.getByText("Cancel “Party”?"))
			.not.toBeInTheDocument();
		expect(cancelEvent).not.toHaveBeenCalled();
		await cancel.click();
		await screen
			.getByRole("button", { name: "Cancel event", exact: true })
			.click();
		await expect
			.element(screen.getByText("The event was cancelled."))
			.toBeVisible();
		expect(cancelEvent).toHaveBeenCalledExactlyOnceWith({
			sourceKey: "builtin:calendar/event:1",
			scope: "this",
			at: NEXT.at,
		});
		expect(listed(call)).toBe(2);
	});

	it("says why an event cannot be opened or cancelled", async () => {
		let gone = true;
		const { screen, call } = await mount({
			ownEvent: () => {
				if (gone) throw refusal(m.error_event_unknown());
				return own;
			},
			cancelEvent: () => {
				throw refusal(m.error_event_date());
			},
		});
		await screen.getByRole("button", { name: "Change event: Party" }).click();
		await expect
			.element(
				screen.getByText(
					"This event no longer exists, or somebody else created it.",
				),
			)
			.toBeVisible();
		await vi.waitFor(() => expect(listed(call)).toBe(2));
		gone = false;
		await screen.getByRole("button", { name: "Cancel event: Party" }).click();
		await screen
			.getByRole("button", { name: "Cancel event", exact: true })
			.click();
		await expect
			.element(
				screen.getByText("This date of the series no longer takes place."),
			)
			.toBeVisible();
	});

	it("says when the lists cannot be loaded", async () => {
		const { screen } = await mount({
			invitations: () => {
				throw new Error("down");
			},
		});
		await expect
			.element(screen.getByText("The events could not be loaded."))
			.toBeVisible();
	});
});
