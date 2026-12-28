import { defineClient } from "@tingbok/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { mountPluginComponent } from "../../../../tests/helpers/plugin-client/mount.ts";
import PropsProbe from "../../../../tests/helpers/plugin-client/PropsProbe.svelte";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import client from "./client.ts";
import AttendancePanel from "./AttendancePanel.svelte";
import PersonPicker from "../people/PersonPicker.svelte";

vi.mock("./i18n.gen.js", async () => {
	const { englishMessages } =
		await import("../../../../tests/helpers/plugin-samples.ts");
	const { default: messages } = await import("./messages/en.json");
	// A message is a text, or an object with the text and a note for translators.
	const texts = Object.fromEntries(
		Object.entries(messages).map(([key, value]) => [
			key,
			typeof value === "string" ? value : value.message,
		]),
	);
	return englishMessages(texts);
});
vi.mock("../people/i18n.gen.js", async () => {
	const { englishMessages } =
		await import("../../../../tests/helpers/plugin-samples.ts");
	const { default: texts } = await import("../people/messages/en.json");
	return englishMessages(texts);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

type Vote = { eligible: boolean; reason?: string };
type Entry = {
	personId: string;
	displayName: string;
	kind: "member" | "guest" | "contact";
	from?: string;
	until?: string;
	weight?: number;
	vote?: Vote;
	proxyFor?: { personId: string; displayName: string; vote?: Vote }[];
};

type View = { now?: string; entries: Entry[]; expected: unknown[] };

/** What the count action answers unless a test gives another answer: one member, no quorum set. */
const plainCount = {
	count: { members: 1, weight: 1, represented: 0, guests: 0 },
	all: {},
};

/** The attendance a fake server answers, and every action the panel calls. */
function fakeServer(
	view: View,
	refuse: string[] = [],
	picks: { people: unknown[]; groups: unknown[] } = { people: [], groups: [] },
	counted: unknown = plainCount,
) {
	const calls: { action: string; input: unknown }[] = [];
	const call = vi.fn(
		async (_plugin: string, action: string, input: unknown) => {
			calls.push({ action, input });
			if (refuse.includes(action)) throw new Error("refused");
			if (action === "listAttendance") return view;
			if (action === "addGuest") return { personId: "P-9", changed: true };
			if (action === "pickPeople") return picks;
			if (action === "count") return counted;
			return { changed: true };
		},
	);
	return { call, calls };
}

const anna: Entry = {
	personId: "P-1",
	displayName: "Anna",
	kind: "member",
	from: "09:00",
};
const carl: Entry = { personId: "P-2", displayName: "Carl", kind: "guest" };

const expected = [
	{ personId: "P-1", displayName: "Anna", kind: "member", present: true },
	{ personId: "P-3", displayName: "Bo", kind: "member", present: false },
];

/** The runtime with the attendance entry and the people plugin's picker, answering through `call`. */
function runtimeWith(
	call: ReturnType<typeof fakeServer>["call"],
	withPeople = true,
) {
	const attendance = {
		id: "builtin:attendance",
		version: "0.1.0",
		manifest: {
			id: "builtin:attendance",
			version: "0.1.0",
			dependencies: { required: { "builtin:people": "^0.3.0" } },
		} as never,
		entry: client as never,
	};
	const people = {
		id: "builtin:people",
		version: "0.3.0",
		manifest: { id: "builtin:people", version: "0.3.0" } as never,
		entry: {
			kind: "client",
			setup: () => ({ PersonPicker }),
		} as never,
	};
	return new ClientRuntime(
		(withPeople ? [attendance, people] : [attendance]) as never,
		call as never,
	);
}

async function show(
	view: View,
	options: {
		canEdit?: boolean;
		refuse?: string[];
		picks?: { people: unknown[]; groups: unknown[] };
		withPeople?: boolean;
		counted?: unknown;
	} = {},
) {
	const server = fakeServer(
		view,
		options.refuse,
		options.picks,
		options.counted,
	);
	const screen = await render(Provide, {
		props: {
			runtime: runtimeWith(server.call, options.withPeople ?? true),
			scope: "builtin:attendance",
			target: AttendancePanel as never,
			props: {
				protocolId: "proto-1",
				canEdit: options.canEdit ?? true,
				canReadInternal: true,
			},
		},
	});
	await screen.getByRole("heading", { name: "Attendance", level: 2 }).element();
	return { ...server, screen };
}

describe("AttendancePanel", () => {
	it("shows nothing and asks for nothing when the reader may not read the internal parts", async () => {
		const server = fakeServer({ entries: [anna], expected });
		const screen = await render(Provide, {
			props: {
				runtime: runtimeWith(server.call, true),
				scope: "builtin:attendance",
				target: AttendancePanel as never,
				props: {
					protocolId: "proto-1",
					canEdit: false,
					canReadInternal: false,
				},
			},
		});
		expect(screen.container.textContent).toBe("");
		expect(server.calls).toEqual([]);
	});

	it("lists the expected members as a checklist and the attendees with their times", async () => {
		const { screen } = await show({ entries: [anna, carl], expected });
		await expect
			.element(screen.getByRole("checkbox", { name: "Anna" }))
			.toBeChecked();
		await expect
			.element(screen.getByRole("checkbox", { name: "Bo" }))
			.not.toBeChecked();
		await expect.element(screen.getByText("Guest").first()).toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: "Save times for Anna" }))
			.toBeVisible();
	});

	it("ticks a person present and reads the attendance again", async () => {
		const { calls, screen } = await show({ entries: [], expected });
		await screen.getByRole("checkbox", { name: "Bo" }).click();
		await vi.waitFor(() =>
			expect(calls.map((call) => call.action)).toContain("setPresent"),
		);
		expect(calls.find((call) => call.action === "setPresent")!.input).toEqual({
			protocolId: "proto-1",
			personId: "P-3",
			present: true,
		});
		expect(
			calls.filter((call) => call.action === "listAttendance").length,
		).toBeGreaterThan(1);
	});

	it("takes an attendee off the list with its remove button", async () => {
		const { calls, screen } = await show({ entries: [anna], expected: [] });
		await screen.getByRole("button", { name: "Remove Anna" }).click();
		await vi.waitFor(() =>
			expect(calls.map((call) => call.action)).toContain("setPresent"),
		);
		expect(calls.find((call) => call.action === "setPresent")!.input).toEqual({
			protocolId: "proto-1",
			personId: "P-1",
			present: false,
		});
	});

	it("saves the arrival and departure times that an editor types in", async () => {
		const { calls, screen } = await show({ entries: [anna], expected: [] });
		await screen.getByLabelText("Arrived").fill("08:45");
		await screen.getByLabelText("Left").fill("11:15");
		await screen.getByRole("button", { name: "Save times for Anna" }).click();
		await vi.waitFor(() =>
			expect(calls.map((call) => call.action)).toContain("setTimes"),
		);
		expect(calls.find((call) => call.action === "setTimes")!.input).toEqual({
			protocolId: "proto-1",
			personId: "P-1",
			from: "08:45",
			until: "11:15",
		});
	});

	it("saves the arrival and departure times of an attendee, clearing the empty one", async () => {
		const { calls, screen } = await show({ entries: [anna], expected: [] });
		await screen.getByRole("button", { name: "Save times for Anna" }).click();
		await vi.waitFor(() =>
			expect(calls.map((call) => call.action)).toContain("setTimes"),
		);
		expect(calls.find((call) => call.action === "setTimes")!.input).toEqual({
			protocolId: "proto-1",
			personId: "P-1",
			from: "09:00",
			until: null,
		});
	});

	it("adds a guest with the note when one is given, and clears the form", async () => {
		const { calls, screen } = await show({ entries: [], expected: [] });
		await screen.getByLabelText("Guest name").fill("Dora");
		await screen.getByLabelText("Note (optional)").fill("from the club");
		await screen.getByRole("button", { name: "Add guest" }).click();
		await vi.waitFor(() =>
			expect(calls.map((call) => call.action)).toContain("addGuest"),
		);
		expect(calls.find((call) => call.action === "addGuest")!.input).toEqual({
			protocolId: "proto-1",
			name: "Dora",
			note: "from the club",
		});
		await expect.element(screen.getByLabelText("Guest name")).toHaveValue("");
	});

	it("adds a guest without a note when the note is empty", async () => {
		const { calls, screen } = await show({ entries: [], expected: [] });
		await screen.getByLabelText("Guest name").fill("Eli");
		await screen.getByRole("button", { name: "Add guest" }).click();
		await vi.waitFor(() =>
			expect(calls.map((call) => call.action)).toContain("addGuest"),
		);
		expect(calls.find((call) => call.action === "addGuest")!.input).toEqual({
			protocolId: "proto-1",
			name: "Eli",
		});
	});

	it("reports a refused change in an alert and the live region, without a thrown error", async () => {
		const { screen } = await show(
			{ entries: [anna], expected: [] },
			{ refuse: ["setPresent"] },
		);
		await screen.getByRole("button", { name: "Remove Anna" }).click();
		await expect
			.element(screen.getByText("Attendance could not be saved.").first())
			.toBeVisible();
	});

	it("shows the times as text and no controls to a reader who may not edit", async () => {
		const { screen } = await show(
			{ entries: [anna, carl], expected },
			{ canEdit: false },
		);
		await expect
			.element(screen.getByRole("checkbox", { name: "Bo" }))
			.toBeDisabled();
		await expect.element(screen.getByText(/Arrived: 09:00/)).toBeVisible();
		expect(screen.getByLabelText("Guest name").elements()).toEqual([]);
		expect(
			screen.getByRole("button", { name: "Add guest" }).elements(),
		).toEqual([]);
	});

	it("lists a guest of the expected list with its guest badge", async () => {
		const { screen } = await show({
			entries: [],
			expected: [
				{ personId: "P-4", displayName: "Eva", kind: "guest", present: false },
			],
		});
		await expect
			.element(screen.getByRole("checkbox", { name: "Eva" }))
			.not.toBeChecked();
		await expect.element(screen.getByText("Guest")).toBeVisible();
	});

	it("shows how the expected members answered the invitation", async () => {
		const { screen } = await show({
			entries: [],
			expected: ["accepted", "declined", "tentative", "none", undefined].map(
				(invitation, index) => ({
					personId: `P-${index}`,
					displayName: `Person ${index}`,
					kind: "member",
					present: false,
					...(invitation === undefined ? {} : { invitation }),
				}),
			),
		});
		for (const answer of ["Accepted", "Declined", "Maybe", "No answer yet"]) {
			await expect
				.element(screen.getByText(answer, { exact: true }))
				.toBeVisible();
		}
		await expectNoAxeViolations(screen.container);
	});

	it("shows an alert when the attendance cannot be read on load", async () => {
		const { screen } = await show(
			{ entries: [], expected: [] },
			{ refuse: ["listAttendance"] },
		);
		await expect
			.element(screen.getByText("Attendance could not be saved.").first())
			.toBeVisible();
	});

	it("adds the person chosen from the registry to the attendance", async () => {
		const { calls, screen } = await show(
			{ entries: [], expected: [] },
			{
				picks: {
					people: [{ personId: "P-3", displayName: "Bo", handle: undefined }],
					groups: [],
				},
			},
		);
		await screen
			.getByRole("combobox", { name: "Add a person from the registry" })
			.fill("Bo");
		await screen.getByRole("option", { name: "Bo" }).click();
		await screen.getByRole("button", { name: "Add to attendance" }).click();
		await vi.waitFor(() =>
			expect(calls.map((call) => call.action)).toContain("setPresent"),
		);
		expect(calls.find((call) => call.action === "setPresent")!.input).toEqual({
			protocolId: "proto-1",
			personId: "P-3",
			present: true,
		});
	});

	it("shows a dash for the arrival and departure an attendee has no time for, to a reader", async () => {
		const { screen } = await show(
			{ entries: [carl], expected: [] },
			{ canEdit: false },
		);
		await expect
			.element(screen.getByText(/Arrived: – · Left: –/))
			.toBeVisible();
	});

	it("keeps the chosen person when the add is refused", async () => {
		const { screen } = await show(
			{ entries: [], expected: [] },
			{
				refuse: ["setPresent"],
				picks: {
					people: [{ personId: "P-3", displayName: "Bo", handle: undefined }],
					groups: [],
				},
			},
		);
		await screen
			.getByRole("combobox", { name: "Add a person from the registry" })
			.fill("Bo");
		await screen.getByRole("option", { name: "Bo" }).click();
		await screen.getByRole("button", { name: "Add to attendance" }).click();
		await expect
			.element(screen.getByRole("button", { name: "Add to attendance" }))
			.toBeVisible();
	});

	it("keeps the guest's name when the add is refused", async () => {
		const { screen } = await show(
			{ entries: [], expected: [] },
			{ refuse: ["addGuest"] },
		);
		await screen.getByLabelText("Guest name").fill("Dora");
		await screen.getByRole("button", { name: "Add guest" }).click();
		await expect
			.element(screen.getByText("Attendance could not be saved.").first())
			.toBeVisible();
		await expect
			.element(screen.getByLabelText("Guest name"))
			.toHaveValue("Dora");
	});

	it("offers the guest form without the registry picker when the people plugin is not running", async () => {
		const { screen } = await show(
			{ entries: [], expected: [] },
			{ withPeople: false },
		);
		await expect.element(screen.getByLabelText("Guest name")).toBeVisible();
		expect(
			screen
				.getByRole("combobox", { name: "Add a person from the registry" })
				.elements(),
		).toEqual([]);
	});

	it("shows an attendee's arrival and departure to a reader", async () => {
		const { screen } = await show(
			{
				entries: [{ ...anna, until: "10:30" }],
				expected: [],
			},
			{ canEdit: false },
		);
		await expect
			.element(screen.getByText(/Arrived: 09:00 · Left: 10:30/))
			.toBeVisible();
	});

	it("shows a departure without an arrival to a reader, with a dash for the arrival", async () => {
		const { screen } = await show(
			{
				entries: [
					{
						personId: "P-5",
						displayName: "Dee",
						kind: "member",
						until: "10:30",
					},
				],
				expected: [],
			},
			{ canEdit: false },
		);
		await expect
			.element(screen.getByText(/Arrived: – · Left: 10:30/))
			.toBeVisible();
	});

	it("says so when nobody is recorded yet", async () => {
		const { screen } = await show({ entries: [], expected: [] });
		await expect
			.element(screen.getByText("No attendance recorded yet."))
			.toBeVisible();
	});

	it("is accessible while editing", async () => {
		const { screen } = await show({ entries: [anna, carl], expected });
		await expectNoAxeViolations(screen.container);
	});

	it("is accessible read-only", async () => {
		const { screen } = await show(
			{ entries: [anna], expected },
			{ canEdit: false },
		);
		await expectNoAxeViolations(screen.container);
	});

	it("says who may not vote and who else may, with the reason", async () => {
		const { screen } = await show({
			entries: [
				{
					...anna,
					vote: { eligible: false, reason: "Left the club" },
					proxyFor: [
						{
							personId: "P-4",
							displayName: "Dora",
							vote: { eligible: false },
						},
						{ personId: "P-5", displayName: "Emil", vote: { eligible: true } },
						{ personId: "P-6", displayName: "Finn" },
					],
				},
				{ ...carl, vote: { eligible: true } },
			],
			expected: [
				{ ...expected[1], vote: { eligible: false, reason: "Fee not paid" } },
			],
		});
		for (const text of [
			"No right to vote – Left the club",
			"No right to vote – Fee not paid",
			"Dora: no right to vote",
			"Emil: has the right to vote",
			"Has the right to vote",
		]) {
			await expect.element(screen.getByText(text)).toBeVisible();
		}
		expect(screen.container.textContent).not.toContain("Finn:");
		await expectNoAxeViolations(screen.container);
	});

	it("shows the counts with proxies and weight, and that the meeting is quorate", async () => {
		const { calls, screen } = await show(
			{
				now: "19:05",
				entries: [
					{
						...anna,
						weight: 5,
						proxyFor: [
							{ personId: "P-4", displayName: "Dora" },
							{ personId: "P-5", displayName: "Emil" },
						],
					},
				],
				expected: [],
			},
			{
				counted: {
					count: { members: 3, weight: 7, represented: 2, guests: 1 },
					all: { members: 4, weight: 9 },
					quorum: { fraction: { num: 1, den: 2, strict: true } },
					state: { status: "met", heads: 3 },
				},
			},
		);
		await expect.element(screen.getByText("Quorate")).toBeVisible();
		await expect
			.element(screen.getByText("{{3 members present}}", { exact: false }))
			.toBeVisible();
		await expect.element(screen.getByText("Of them by proxy: 2")).toBeVisible();
		await expect.element(screen.getByText("Vote weight: 7")).toBeVisible();
		await expect.element(screen.getByText("Guests: 1")).toBeVisible();
		await expect
			.element(
				screen.getByText("{{Needs 3 members present}}", { exact: false }),
			)
			.toBeVisible();
		await expect.element(screen.getByText("Vote weight: 5")).toBeVisible();
		await expect
			.element(screen.getByText(/^Votes by proxy for Dora.+Emil$/))
			.toBeVisible();
		expect(calls.find((call) => call.action === "count")!.input).toEqual({
			protocolId: "proto-1",
			time: "19:05",
		});
		await expectNoAxeViolations(screen.container);
	});

	it("counts the whole meeting on request", async () => {
		const { calls, screen } = await show({
			now: "19:05",
			entries: [anna],
			expected: [],
		});
		await expect
			.element(screen.getByText("{{1 member present}}", { exact: false }))
			.toBeVisible();
		await expect
			.element(screen.getByText("Of them by proxy", { exact: false }))
			.not.toBeInTheDocument();
		await screen.getByRole("button", { name: "Whole meeting" }).click();
		await vi.waitFor(() =>
			expect(
				calls.filter((call) => call.action === "count").at(-1)!.input,
			).toEqual({ protocolId: "proto-1" }),
		);
		await expect
			.element(screen.getByRole("button", { name: "Whole meeting" }))
			.not.toBeInTheDocument();
		// A time typed in counts the attendance at that time again.
		await screen.getByRole("textbox", { name: "At" }).fill("8:30 PM");
		await userEvent.keyboard("{Tab}");
		await vi.waitFor(() =>
			expect(
				calls.filter((call) => call.action === "count").at(-1)!.input,
			).toEqual({ protocolId: "proto-1", time: "20:30" }),
		);
	});

	it("says when the meeting is not quorate, with the weight it needs", async () => {
		const { screen } = await show(
			{ entries: [anna], expected: [] },
			{
				counted: {
					count: { members: 1, weight: 1, represented: 0, guests: 0 },
					all: { members: 4, weight: 9 },
					quorum: { min: 2, fraction: { num: 1, den: 2 }, weighted: true },
					state: { status: "not-met", heads: 2, weight: 5 },
				},
			},
		);
		await expect.element(screen.getByText("Not quorate")).toBeVisible();
		await expect
			.element(screen.getByText("Needs a vote weight of 5"))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
	});

	it("says when the quorum cannot be known, and when counting fails", async () => {
		const unknown = await show(
			{ entries: [], expected: [] },
			{
				counted: {
					...plainCount,
					quorum: { fraction: { num: 1, den: 2 } },
					state: { status: "unknown" },
				},
			},
		);
		await expect
			.element(unknown.screen.getByText("Quorum not known", { exact: false }))
			.toBeVisible();
		unknown.screen.unmount();
		const failing = await show(
			{ entries: [], expected: [] },
			{ refuse: ["count"] },
		);
		await expect
			.element(
				failing.screen.getByText("Attendance could not be saved.").first(),
			)
			.toBeVisible();
	});

	it("has a place for other plugins, which hear who may edit", async () => {
		for (const canEdit of [true, false]) {
			const { screen } = await mountPluginComponent({
				pluginId: "builtin:attendance",
				entry: client,
				target: AttendancePanel,
				props: { protocolId: "p-1", canEdit, canReadInternal: true },
				answers: {
					listAttendance: () => ({ entries: [], expected: [] }),
					count: () => plainCount,
				},
				enabled: [
					{
						pluginId: "example:extension",
						entry: defineClient(({ ui }) => {
							ui.slot("builtin:attendance/attendance.panel", PropsProbe);
						}),
					},
				],
			});
			await expect
				.element(
					screen.getByText(JSON.stringify({ protocolId: "p-1", canEdit })),
				)
				.toBeVisible();
			await screen.unmount();
		}
	});
});
