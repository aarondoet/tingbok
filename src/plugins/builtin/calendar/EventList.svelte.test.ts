import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { mountPluginComponent } from "../../../../tests/helpers/plugin-client/mount.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import client from "./client.ts";
import EventList from "./EventList.svelte";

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

const EVENTS = [
	{
		id: "e1",
		title: "Board meeting",
		start: "2026-12-12T18:00:00",
		end: "2026-12-12T19:30:00",
		allDay: false,
		calendar: { name: "Work", scope: "user" },
	},
	{ id: "e2", title: "Office closed", start: "2026-12-24", allDay: true },
	{
		id: "e3",
		title: "Open house",
		start: "2026-12-13T09:00:00",
		allDay: false,
		calendar: { name: "Office", scope: "shared" },
	},
];

function mount(events: unknown[], props: Record<string, unknown> = {}) {
	return mountPluginComponent({
		pluginId: "builtin:calendar",
		entry: client,
		target: EventList,
		props: { events, ...props },
		answers: {},
	});
}

describe("EventList", () => {
	it("lists each event with its times and the calendar it is written to, in text", async () => {
		const { screen } = await mount(EVENTS);
		await expect.element(screen.getByText("Board meeting")).toBeInTheDocument();
		await expect
			.element(
				screen.getByText(
					"Starts 2026-12-12T18:00:00, Ends 2026-12-12T19:30:00",
				),
			)
			.toBeInTheDocument();
		await expect
			.element(screen.getByText("Work · Your calendar"))
			.toBeInTheDocument();
		await expect
			.element(screen.getByText("All day, 2026-12-24"))
			.toBeInTheDocument();
		await expect
			.element(screen.getByText("Office · Shared"))
			.toBeInTheDocument();
		await expect
			.element(screen.getByText("Starts 2026-12-13T09:00:00"))
			.toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("flags an event that was changed in its calendar and overwritten, in text", async () => {
		const { screen } = await mount([{ ...EVENTS[1], flagged: true }]);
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
		const { screen } = await mount([]);
		await expect.element(screen.getByText("No events.")).toBeInTheDocument();
	});

	it("renders each row with the row component a consumer gives", async () => {
		const Custom = (await import("./EventRow.svelte")).default;
		const { screen } = await mount([EVENTS[1]], { row: Custom });
		await expect.element(screen.getByText("Office closed")).toBeInTheDocument();
	});
});
