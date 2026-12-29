import { refusal } from "../../../../tests/helpers/plugin-client/refusal.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import BlockEvents from "./BlockEvents.svelte";
import BlockEventsHarness from "./BlockEventsHarness.svelte";
import client from "./client.ts";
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

const OFFSITE = {
	id: "a|2027-03-02",
	title: "Offsite",
	start: "2027-03-02",
	end: "2027-03-03",
	allDay: true,
	calendar: { name: "Office", scope: "shared" },
	flagged: false,
};

const SHARED_CALENDARS = [
	{
		id: "office",
		displayName: "Office",
		scope: "shared",
		push: true,
		isDefault: false,
	},
];

/** The props the preview gives a calendar block: its lang, source, attributes, body and protocol. */
function props(body = "") {
	return {
		lang: "calendar",
		source: "range: P7D",
		attributes: { range: "P7D" },
		body,
		protocolId: "p-1",
	};
}

describe("BlockEvents", () => {
	it("shows the events of a draft live, with the capture and add choices", async () => {
		const { screen, call } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: BlockEvents,
			props: props(),
			answers: {
				blockEvents: () => ({
					mode: "live",
					events: [
						OFFSITE,
						{
							id: "c|2027-03-05T12:00:00",
							title: "Deadline",
							start: "2027-03-05T12:00:00",
							allDay: false,
							calendar: { name: "Office", scope: "shared" },
							flagged: false,
						},
					],
					addable: [{ id: "office", name: "Office" }],
				}),
				calendars: () => SHARED_CALENDARS,
			},
		});
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "blockEvents", {
				protocolId: "p-1",
				attributes: { range: "P7D" },
			}),
		);
		await settle();
		await expect
			.element(screen.getByRole("region", { name: "Upcoming events" }))
			.toBeInTheDocument();
		await expect.element(screen.getByText("Offsite")).toBeInTheDocument();
		await expect.element(screen.getByText("Deadline")).toBeInTheDocument();
		await expect
			.element(screen.getByRole("button", { name: "Capture now" }))
			.toBeInTheDocument();
		await expect
			.element(screen.getByRole("button", { name: "Add event" }))
			.toHaveAttribute("aria-expanded", "false");
		await expectNoAxeViolations(screen.container);
	});

	it("captures the events into the protocol when asked, and says so", async () => {
		const { screen, call } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: BlockEvents,
			props: props(),
			answers: {
				blockEvents: () => ({ mode: "live", events: [], addable: [] }),
				captureNow: () => ({}),
			},
		});
		await expect
			.element(screen.getByText("No events in this range."))
			.toBeInTheDocument();
		await screen.getByRole("button", { name: "Capture now" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "captureNow", {
				protocolId: "p-1",
			}),
		);
		await expect
			.element(screen.getByText("The events were captured into the protocol."))
			.toBeInTheDocument();
	});

	it("names a refused capture in an alert", async () => {
		const { screen } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: BlockEvents,
			props: props(),
			answers: {
				blockEvents: () => ({ mode: "live", events: [], addable: [] }),
				captureNow: () => {
					throw refusal(m.error_calendar_not_shared());
				},
			},
		});
		await screen.getByRole("button", { name: "Capture now" }).click();
		await expect
			.element(
				screen.getByText(
					"This block names a calendar that is not shared. A protocol can show only shared calendars.",
				),
			)
			.toBeInTheDocument();
	});

	it("shows an unknown failure of a capture as the generic text", async () => {
		const { screen } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: BlockEvents,
			props: props(),
			answers: {
				blockEvents: () => ({ mode: "live", events: [], addable: [] }),
				captureNow: () => {
					throw new Error("something-else");
				},
			},
		});
		await screen.getByRole("button", { name: "Capture now" }).click();
		await expect
			.element(screen.getByText("Something went wrong. Try again."))
			.toBeInTheDocument();
	});

	it("opens the add-event form for shared calendars, and reloads the events after a create", async () => {
		const { screen, call } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: BlockEvents,
			props: props(),
			answers: {
				blockEvents: () => ({
					mode: "live",
					events: [],
					addable: [{ id: "office", name: "Office" }],
				}),
				calendars: () => SHARED_CALENDARS,
				createSharedEvent: () => ({ href: "/office/new.ics" }),
			},
		});
		const add = screen.getByRole("button", { name: "Add event" });
		await add.click();
		await expect
			.element(screen.getByRole("button", { name: "Hide the form" }))
			.toHaveAttribute("aria-expanded", "true");
		await expect
			.element(
				screen.getByRole("heading", {
					name: "New event in a shared calendar",
				}),
			)
			.toBeInTheDocument();
		await screen.getByLabelText("Title").fill("Planning");
		await screen.getByLabelText("Start").fill("2027-03-05");
		await screen.getByRole("button", { name: "Create event" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith(
				"builtin:calendar",
				"createSharedEvent",
				expect.objectContaining({ calendarId: "office", title: "Planning" }),
			),
		);
		// The events are loaded again, so the new event shows at once.
		await vi.waitFor(() =>
			expect(
				call.mock.calls.filter((item) => item[1] === "blockEvents"),
			).toHaveLength(2),
		);
		await expect
			.element(screen.getByText("The event was created."))
			.toBeInTheDocument();
		await screen.getByRole("button", { name: "Hide the form" }).click();
		await expect
			.element(screen.getByRole("button", { name: "Add event" }))
			.toHaveAttribute("aria-expanded", "false");
	});

	it("shows the captured list of a saved or published protocol, not the calendars", async () => {
		const { screen, call } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: BlockEvents,
			props: props(
				"- 2027-03-02 Offsite (Office)\n- 2027-03-05 Planning (Office)\nA note",
			),
			answers: {
				blockEvents: () => ({ mode: "captured", events: [], addable: [] }),
			},
		});
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith(
				"builtin:calendar",
				"blockEvents",
				expect.anything(),
			),
		);
		await settle();
		await expect
			.element(
				screen.getByText(
					"This list was captured when the protocol was saved or published.",
				),
			)
			.toBeInTheDocument();
		await expect
			.element(screen.getByRole("list", { name: "Events" }))
			.toBeInTheDocument();
		await expect
			.element(screen.getByText("2027-03-05 Planning (Office)"))
			.toBeInTheDocument();
		await expect
			.element(screen.getByRole("button", { name: "Capture now" }))
			.not.toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("says so for a captured list that has no events", async () => {
		const { screen } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: BlockEvents,
			props: props(),
			answers: {
				blockEvents: () => ({ mode: "captured", events: [], addable: [] }),
			},
		});
		await expect
			.element(screen.getByText("No events in this range."))
			.toBeInTheDocument();
	});

	it("shows two captured events that read the same", async () => {
		const { screen } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: BlockEvents,
			props: props(
				"- 2027-03-02 Offsite (Office)\n- 2027-03-02 Offsite (Office)",
			),
			answers: {
				blockEvents: () => ({ mode: "captured", events: [], addable: [] }),
			},
		});
		await expect
			.poll(() => screen.getByRole("listitem").elements().length)
			.toBe(2);
	});

	it("names a failure to read the events in an alert", async () => {
		const { screen } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: BlockEvents,
			props: props(),
			answers: {
				blockEvents: () => {
					throw refusal(m.error_forbidden());
				},
			},
		});
		await expect
			.element(
				screen.getByText(
					"The live events of this draft are not available to you.",
				),
			)
			.toBeInTheDocument();
	});
});

describe("BlockEvents when its settings change", () => {
	it("asks again for the new settings, and shows only the answer to the latest request", async () => {
		const pending = new Map<string, (answer: unknown) => void>();
		const { screen, call } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: BlockEventsHarness,
			props: { label: "Wider range" },
			answers: {
				blockEvents: (input) =>
					new Promise((resolve) => {
						pending.set(
							(input as { attributes: { range: string } }).attributes.range,
							resolve,
						);
					}),
			},
		});
		await vi.waitFor(() => expect(pending.has("P7D")).toBe(true));
		(
			screen.container.querySelector("[data-testid=wider]") as HTMLElement
		).click();
		await vi.waitFor(() => expect(pending.has("P30D")).toBe(true));
		expect(call).toHaveBeenCalledTimes(2);
		// The wider answer arrives first; the earlier one arrives late and is dropped.
		pending.get("P30D")!({
			mode: "live",
			events: [{ ...OFFSITE, id: "wide", title: "Wide range" }],
			addable: [],
		});
		await expect.element(screen.getByText("Wide range")).toBeInTheDocument();
		pending.get("P7D")!({
			mode: "live",
			events: [{ ...OFFSITE, id: "narrow", title: "Narrow range" }],
			addable: [],
		});
		await settle();
		await expect.element(screen.getByText("Wide range")).toBeInTheDocument();
		await expect
			.element(screen.getByText("Narrow range"))
			.not.toBeInTheDocument();
	});

	it("drops a late failure of an earlier request, too", async () => {
		const pending = new Map<
			string,
			{ resolve: (answer: unknown) => void; reject: (error: unknown) => void }
		>();
		const { screen } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: BlockEventsHarness,
			props: { label: "Wider range" },
			answers: {
				blockEvents: (input) =>
					new Promise((resolve, reject) => {
						pending.set(
							(input as { attributes: { range: string } }).attributes.range,
							{ resolve, reject },
						);
					}),
			},
		});
		await vi.waitFor(() => expect(pending.has("P7D")).toBe(true));
		(
			screen.container.querySelector("[data-testid=wider]") as HTMLElement
		).click();
		await vi.waitFor(() => expect(pending.has("P30D")).toBe(true));
		pending.get("P30D")!.resolve({
			mode: "live",
			events: [{ ...OFFSITE, id: "wide", title: "Wide range" }],
			addable: [],
		});
		await expect.element(screen.getByText("Wide range")).toBeInTheDocument();
		// The earlier request fails late: its failure is not shown, the wider events stay.
		pending.get("P7D")!.reject(refusal(m.error_account_unreachable()));
		await settle();
		expect(screen.container.textContent).not.toContain(
			m.error_account_unreachable(),
		);
		await expect.element(screen.getByText("Wide range")).toBeInTheDocument();
	});

	it("does not ask again when the parent passes the same settings as a new object", async () => {
		const { screen, call } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: BlockEvents,
			props: props(),
			answers: {
				blockEvents: () => ({ mode: "live", events: [], addable: [] }),
			},
		});
		await expect.element(screen.getByText(m.block_empty())).toBeInTheDocument();
		expect(call).toHaveBeenCalledTimes(1);
		// The same settings, a new object and a new captured body: the query is unchanged, so no request.
		await screen.rerender({ props: props("- 2027-03-02 Offsite (Office)") });
		await settle();
		expect(call).toHaveBeenCalledTimes(1);
	});
});
