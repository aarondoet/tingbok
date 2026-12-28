import { refusal } from "../../../../tests/helpers/plugin-client/refusal.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { m } from "./i18n.gen.js";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { createPeopleFake } from "../../../../tests/helpers/people-fake.ts";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import peopleClient from "../people/client.ts";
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

/** What the form sends when nobody is invited. */
const NO_ONE = { people: [], groups: [], addresses: [] };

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
			...NO_ONE,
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
				...NO_ONE,
			}),
		);
	});

	it("invites people, groups and addresses, and names a line that is no address", async () => {
		const { call: people } = createPeopleFake();
		const { screen, call } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: EventForm,
			enabled: [{ pluginId: "builtin:people", entry: peopleClient }],
			answers: {
				calendars: () => CALENDARS,
				createEvent: () => ({ href: "/x/1.ics" }),
				pickPeople: (input) => people("builtin:people", "pickPeople", input),
			},
		});
		await settle();
		await screen.getByRole("textbox", { name: "Title" }).fill("Dinner");
		await screen.getByRole("textbox", { name: "Start" }).fill("2026-12-24");
		const picker = screen.getByRole("combobox", {
			name: "People and groups (optional)",
		});
		await picker.fill("Jane");
		await screen.getByRole("option", { name: /Jane Doe/ }).click();
		await picker.fill("Exec");
		await screen.getByRole("option", { name: /Executive/ }).click();
		const addresses = screen.getByRole("textbox", {
			name: "Mail addresses (optional)",
		});
		await addresses.fill("Gus Guest <gus@example.org>\nnobody");
		await screen.getByRole("button", { name: "Create event" }).click();
		await expect
			.element(
				screen.getByText("This line is not a mail address: nobody", {
					exact: true,
				}),
			)
			.toBeVisible();
		expect(call.mock.calls.map(([, name]) => name)).not.toContain(
			"createEvent",
		);
		await forEachPointer(async () => {
			await expectNoAxeViolations(screen.container);
		});

		await addresses.fill("Gus Guest <gus@example.org>\nplain@example.org");
		await screen.getByRole("button", { name: "Create event" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith(
				"builtin:calendar",
				"createEvent",
				expect.objectContaining({
					people: ["P-1"],
					groups: ["g-1"],
					addresses: [
						{ address: "gus@example.org", name: "Gus Guest" },
						{ address: "plain@example.org" },
					],
				}),
			),
		);
		await expect.element(addresses).toHaveValue("");
	});

	it("creates a series that begins at the start of the event", async () => {
		const { screen, call } = await mount((input) => {
			if ((input as { rule?: string }).rule === "") {
				throw refusal(m.error_repeat());
			}
			return { href: "/x/1.ics" };
		});
		await settle();
		await screen.getByRole("textbox", { name: "Title" }).fill("Class");
		await screen.getByRole("checkbox", { name: "The event repeats" }).click();
		await expect
			.element(
				screen.getByText("Enter the start first. The repeat begins there."),
			)
			.toBeVisible();
		const start = screen.getByRole("textbox", { name: "Start" });
		await start.fill("2026-12-14T12:00:00");
		await expect
			.element(screen.getByRole("radio", { name: "Weekly" }))
			.toBeVisible();
		// Without a weekday there is no rule, which the server refuses.
		await screen.getByRole("checkbox", { name: "Monday" }).click();
		await screen.getByRole("button", { name: "Create event" }).click();
		await expect
			.element(
				screen.getByText("This repeat is not possible.", { exact: false }),
			)
			.toBeVisible();
		await screen.getByRole("checkbox", { name: "Monday" }).click();
		// Another start moves the repeat to its weekday.
		await start.fill("2026-12-15");
		await forEachPointer(async () => {
			await expectNoAxeViolations(screen.container);
		});
		await screen.getByRole("button", { name: "Create event" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith(
				"builtin:calendar",
				"createEvent",
				expect.objectContaining({
					start: "2026-12-15",
					rule: expect.stringMatching(/FREQ=WEEKLY.*BYDAY=TU/),
				}),
			),
		);
		await expect
			.element(screen.getByRole("checkbox", { name: "The event repeats" }))
			.not.toBeChecked();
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
