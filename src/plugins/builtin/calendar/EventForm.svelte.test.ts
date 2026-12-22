import { refusal } from "../../../../tests/helpers/plugin-client/refusal.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { m } from "./i18n.gen.js";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import client from "./client.ts";
import EventForm from "./EventForm.svelte";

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

const CALENDARS = [
	{
		id: "work",
		displayName: "Work",
		scope: "user",
		push: true,
		isDefault: true,
	},
	{
		id: "family",
		displayName: "Family",
		scope: "user",
		push: false,
		isDefault: false,
	},
];

function mount(
	createEvent: (input: unknown) => unknown = () => ({ href: "/x/1.ics" }),
) {
	return mountPluginComponent({
		pluginId: "builtin:calendar",
		entry: client,
		target: EventForm,
		answers: {
			calendars: () => CALENDARS,
			createEvent,
		},
	});
}

describe("EventForm", () => {
	it("needs a title before it creates the event", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen.getByRole("button", { name: "Create event" }).click();
		await expect
			.element(screen.getByText("Enter a title."))
			.toBeInTheDocument();
		expect(call).not.toHaveBeenCalledWith(
			"builtin:calendar",
			"createEvent",
			expect.anything(),
		);
	});

	it("creates a timed event in the default calendar and announces it", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen.getByRole("textbox", { name: "Title" }).fill("Lunch");
		await screen
			.getByRole("textbox", { name: "Start" })
			.fill("2026-12-14T12:00:00");
		await screen
			.getByRole("textbox", { name: "Location (optional)" })
			.fill("Canteen");
		await screen.getByRole("button", { name: "Create event" }).click();
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("The event was created.");
		expect(call).toHaveBeenCalledWith("builtin:calendar", "createEvent", {
			calendarId: "work",
			title: "Lunch",
			start: "2026-12-14T12:00:00",
			allDay: false,
			location: "Canteen",
		});
	});

	it("creates an all-day event with an end and a description", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen.getByRole("textbox", { name: "Title" }).fill("Holiday");
		await screen.getByRole("checkbox", { name: "All day" }).click();
		await screen.getByRole("textbox", { name: "Start" }).fill("2026-12-24");
		await screen
			.getByRole("textbox", { name: "End (optional)" })
			.fill("2026-12-26");
		await screen
			.getByRole("textbox", { name: "Description (optional)" })
			.fill("Closed");
		await screen.getByRole("button", { name: "Create event" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "createEvent", {
				calendarId: "work",
				title: "Holiday",
				start: "2026-12-24",
				end: "2026-12-26",
				allDay: true,
				description: "Closed",
			}),
		);
	});

	it("names the reason when the server refuses the event", async () => {
		const { screen } = await mount(() => {
			throw refusal(m.error_calendar_not_found());
		});
		await settle();
		await screen.getByRole("textbox", { name: "Title" }).fill("Nope");
		await screen.getByRole("textbox", { name: "Start" }).fill("2026-12-14");
		await screen.getByRole("button", { name: "Create event" }).click();
		await expect
			.element(screen.getByText("That calendar is not available to you."))
			.toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("shows a generic message for a failure the form does not know", async () => {
		const { screen } = await mount(() => {
			throw new Error("something else");
		});
		await settle();
		await screen.getByRole("textbox", { name: "Title" }).fill("Nope");
		await screen.getByRole("button", { name: "Create event" }).click();
		await expect
			.element(screen.getByText("Something went wrong. Try again."))
			.toBeInTheDocument();
	});

	it("creates in a shared calendar through the shared action, when it is shared", async () => {
		const { screen, call } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: EventForm,
			props: { shared: true },
			answers: {
				calendars: () => [
					...CALENDARS,
					{
						id: "office",
						displayName: "Office",
						scope: "shared",
						push: true,
						isDefault: false,
					},
				],
				createEvent: () => ({ href: "/work/x.ics" }),
				createSharedEvent: () => ({ href: "/office/x.ics" }),
			},
		});
		await settle();
		await screen.getByRole("textbox", { name: "Title" }).fill("Planning");
		await screen.getByRole("textbox", { name: "Start" }).fill("2027-03-05");
		await screen.getByRole("button", { name: "Create event" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith(
				"builtin:calendar",
				"createSharedEvent",
				expect.objectContaining({ calendarId: "office", title: "Planning" }),
			),
		);
		expect(call).not.toHaveBeenCalledWith(
			"builtin:calendar",
			"createEvent",
			expect.anything(),
		);
	});
});
