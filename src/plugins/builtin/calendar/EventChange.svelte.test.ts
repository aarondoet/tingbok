import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import {
	type Answers,
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { createPeopleFake } from "../../../../tests/helpers/people-fake.ts";
import { refusal } from "../../../../tests/helpers/plugin-client/refusal.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import peopleClient from "../people/client.ts";
import client from "./client.ts";
import EventChange from "./EventChange.svelte";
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

const KEY = "builtin:calendar/event:1";
const dinner = {
	title: "Dinner",
	start: "2027-02-01T18:00:00",
	end: "2027-02-01T20:00:00",
	allDay: false,
	location: "Canteen",
	description: "Bring bread",
	revision: "r-1",
	dates: [],
	attendees: [
		{ id: "a-1", name: "Ana Example" },
		{ id: "a-2", name: "Gus" },
	],
};
const DATES = [
	{ at: "2027-02-01T18:00:00", start: "2027-02-01T18:00:00" },
	{ at: "2027-02-08T18:00:00", start: "2027-02-09T19:00:00" },
];
const weekly = { ...dinner, rule: "FREQ=WEEKLY;BYDAY=MO", dates: DATES };
/** One date of the series, which has no rule of its own. */
const oneDate = { ...dinner, dates: DATES };

async function mount(
	loaded: object,
	answers: Answers = {},
	enabled: { pluginId: string; entry: unknown }[] = [],
) {
	const onclose = vi.fn();
	const mounted = await mountPluginComponent({
		pluginId: "builtin:calendar",
		entry: client,
		target: EventChange,
		props: { sourceKey: KEY, loaded, onclose },
		enabled,
		answers: { changeEvent: () => ({}), ownEvent: () => weekly, ...answers },
	});
	await settle();
	return { ...mounted, onclose };
}

describe("the dialog that changes an event", () => {
	it("changes a single event, and takes somebody off its list", async () => {
		const { screen, call, onclose } = await mount(dinner);
		await expect
			.element(screen.getByRole("dialog", { name: "Change “Dinner”" }))
			.toBeVisible();
		expect(
			screen.getByRole("combobox", { name: "Which dates?" }).query(),
		).toBeNull();
		await expect
			.element(screen.getByRole("textbox", { name: "Start" }))
			.toHaveValue("2027-02-01T18:00:00");
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(document.body);
		});

		await screen.getByRole("textbox", { name: "Title" }).fill("Supper");
		await screen.getByRole("checkbox", { name: "Gus" }).click();
		await screen.getByRole("checkbox", { name: "Ana Example" }).click();
		await screen.getByRole("checkbox", { name: "Ana Example" }).click();
		await screen
			.getByRole("textbox", { name: "More mail addresses (optional)" })
			.fill("new@example.org");
		await screen.getByRole("button", { name: "Save changes" }).click();
		await vi.waitFor(() => expect(onclose).toHaveBeenCalledWith(true));
		expect(call).toHaveBeenCalledExactlyOnceWith(
			"builtin:calendar",
			"changeEvent",
			{
				sourceKey: KEY,
				scope: "all",
				revision: "r-1",
				title: "Supper",
				start: "2027-02-01T18:00:00",
				end: "2027-02-01T20:00:00",
				allDay: false,
				location: "Canteen",
				description: "Bring bread",
				people: [],
				groups: [],
				addresses: [{ address: "new@example.org" }],
				attendees: ["a-1"],
			},
		);
	});

	it("starts with one date of a series, without a repeat or attendees of its own", async () => {
		const { screen, call, onclose } = await mount(oneDate);
		await expect
			.element(screen.getByRole("combobox", { name: "Which dates?" }))
			.toHaveValue("this");
		expect(
			screen.getByRole("checkbox", { name: "The event repeats" }).query(),
		).toBeNull();
		expect(screen.getByRole("group", { name: "Attendees" }).query()).toBeNull();
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(document.body);
		});
		await screen
			.getByRole("textbox", { name: "Location (optional)" })
			.fill("Garden");
		await screen.getByRole("button", { name: "Save changes" }).click();
		await vi.waitFor(() => expect(onclose).toHaveBeenCalledWith(true));
		expect(call).toHaveBeenCalledExactlyOnceWith(
			"builtin:calendar",
			"changeEvent",
			{
				sourceKey: KEY,
				scope: "this",
				at: "2027-02-01T18:00:00",
				revision: "r-1",
				title: "Dinner",
				start: "2027-02-01T18:00:00",
				end: "2027-02-01T20:00:00",
				allDay: false,
				location: "Garden",
				description: "Bring bread",
			},
		);
	});

	it("shows what the chosen dates say, and sends which they are", async () => {
		const ownEvent = vi.fn((input: unknown) => {
			const { scope, at } = input as { scope: string; at?: string };
			return scope === "this"
				? { ...oneDate, start: at === DATES[1]!.at ? DATES[1]!.start : at }
				: { ...weekly, revision: "r-2", timeZone: "Europe/Berlin" };
		});
		const { screen, call } = await mount(oneDate, { ownEvent });
		const start = screen.getByRole("textbox", { name: "Start" });
		await screen
			.getByRole("combobox", { name: "Date", exact: true })
			.selectOptions(DATES[1]!.at);
		await expect.element(start).toHaveValue("2027-02-09T19:00:00");
		expect(ownEvent).toHaveBeenLastCalledWith({
			sourceKey: KEY,
			scope: "this",
			at: DATES[1]!.at,
		});

		await screen
			.getByRole("combobox", { name: "Which dates?" })
			.selectOptions("The whole series");
		await expect
			.element(
				screen.getByText("The times are in the time zone Europe/Berlin."),
			)
			.toBeVisible();
		await expect
			.element(
				screen.getByText("A changed date that was moved keeps its own time."),
			)
			.toBeVisible();
		await expect
			.element(screen.getByRole("checkbox", { name: "The event repeats" }))
			.toBeChecked();
		expect(ownEvent).toHaveBeenLastCalledWith({
			sourceKey: KEY,
			scope: "all",
		});
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(document.body);
		});
		await screen.getByRole("button", { name: "Save changes" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenLastCalledWith(
				"builtin:calendar",
				"changeEvent",
				expect.objectContaining({
					scope: "all",
					revision: "r-2",
					rule: expect.stringContaining("FREQ=WEEKLY"),
				}),
			),
		);
	});

	it("keeps a rule that the form has no fields for, and invites more people", async () => {
		const { call: people } = createPeopleFake();
		const rule = "FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=1";
		const { screen, call } = await mount(
			{ ...weekly, allDay: true, start: "2027-02-01", end: undefined, rule },
			{
				ownEvent: () => ({ ...weekly, rule }),
				pickPeople: (input) => people("builtin:people", "pickPeople", input),
			},
			[{ pluginId: "builtin:people", entry: peopleClient }],
		);
		await screen
			.getByRole("combobox", { name: "Which dates?" })
			.selectOptions("The whole series");
		await expect
			.element(screen.getByText("Repeats: On the dates of a rule of its own"))
			.toBeVisible();
		const picker = screen.getByRole("combobox", {
			name: "More people and groups (optional)",
		});
		await picker.fill("Jane");
		await screen.getByRole("option", { name: /Jane Doe/ }).click();
		await screen.getByRole("button", { name: "Save changes" }).click();
		// Not the last call: the picker, which is empty again, searches a moment after somebody was chosen.
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith(
				"builtin:calendar",
				"changeEvent",
				expect.objectContaining({ rule, people: ["P-1"] }),
			),
		);
	});

	it("shows the repeat of a series of whole days", async () => {
		const days = {
			...weekly,
			allDay: true,
			start: "2027-02-01",
			end: undefined,
			dates: [],
		};
		const { screen } = await mount(days);
		await expect
			.element(screen.getByRole("checkbox", { name: "Monday" }))
			.toBeChecked();
	});

	it("says why dates cannot be shown", async () => {
		const { screen } = await mount(oneDate, {
			ownEvent: () => {
				throw refusal(m.error_event_date());
			},
		});
		await screen
			.getByRole("combobox", { name: "Which dates?" })
			.selectOptions("This date and all following");
		await expect
			.element(
				screen.getByText("This date of the series no longer takes place."),
			)
			.toBeVisible();
	});

	it("stays open with the reason when the change is refused, and sends nothing without a title", async () => {
		const { screen, call, onclose } = await mount(dinner, {
			changeEvent: () => {
				throw refusal(m.error_event_changed());
			},
		});
		const title = screen.getByRole("textbox", { name: "Title" });
		await title.fill(" ");
		await screen.getByRole("button", { name: "Save changes" }).click();
		await expect.element(screen.getByText("Enter a title.")).toBeVisible();
		expect(call).not.toHaveBeenCalled();
		await title.fill("Supper");
		await screen.getByRole("button", { name: "Save changes" }).click();
		await expect
			.element(
				screen.getByText(
					"The event was changed in the meantime. Load the page again.",
				),
			)
			.toBeVisible();
		await expect.element(title).toHaveValue("Supper");
		expect(onclose).not.toHaveBeenCalled();
		await screen.getByRole("button", { name: "Close" }).click();
		await vi.waitFor(() => expect(onclose).toHaveBeenCalledWith(false));
	});
});
