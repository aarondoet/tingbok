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
import UpcomingWidget from "./UpcomingWidget.svelte";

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

const OCCURRENCES = [
	{
		id: "a|2027-03-15T09:00:00",
		title: "Standup",
		start: "2027-03-15T09:00:00",
		end: "2027-03-15T09:30:00",
		allDay: false,
		calendar: { name: "Work", scope: "user" },
		flagged: false,
	},
	{
		id: "b|2027-03-16",
		title: "Retreat",
		start: "2027-03-16",
		end: "2027-03-17",
		allDay: true,
		calendar: { name: "Office", scope: "shared" },
		flagged: true,
	},
	{
		id: "c|2027-03-18T12:00:00",
		title: "Deadline",
		start: "2027-03-18T12:00:00",
		allDay: false,
		calendar: { name: "Work", scope: "user" },
		flagged: false,
	},
];

describe("UpcomingWidget", () => {
	it("lists the user's events of the next fourteen days, with their calendar and flags", async () => {
		const { screen, call } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: UpcomingWidget,
			answers: { events: () => OCCURRENCES },
		});
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "events", {
				days: 14,
			}),
		);
		await settle();
		await expect
			.element(screen.getByRole("heading", { name: "My upcoming" }))
			.toBeInTheDocument();
		await expect.element(screen.getByText("Standup")).toBeInTheDocument();
		await expect.element(screen.getByText("Retreat")).toBeInTheDocument();
		await expect.element(screen.getByText("Deadline")).toBeInTheDocument();
		await expect
			.element(
				screen.getByText(
					"Changed in the calendar. The app's version replaced the change.",
				),
			)
			.toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("says so when there are no events", async () => {
		const { screen } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: UpcomingWidget,
			answers: { events: () => [] },
		});
		await expect.element(screen.getByText("No events.")).toBeInTheDocument();
	});

	it("names a failure to read the events in an alert", async () => {
		const { screen } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: UpcomingWidget,
			answers: {
				events: () => {
					throw refusal(m.error_calendar_not_found());
				},
			},
		});
		await expect
			.element(screen.getByText("The calendars could not be loaded."))
			.toBeInTheDocument();
	});
});
