import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import client from "./client.ts";
import UpcomingMeetingsWidget from "./UpcomingMeetingsWidget.svelte";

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

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

/** A runtime with the meetings plugin, whose `upcomingMeetings` action answers through `call`. */
function runtimeWith(
	call: (plugin: string, action: string, input: unknown) => Promise<unknown>,
) {
	const meetings = {
		id: "builtin:meetings",
		version: "0.1.0",
		manifest: {
			id: "builtin:meetings",
			version: "0.1.0",
		} as never,
		entry: client as never,
	};
	return new ClientRuntime([meetings] as never, call as never);
}

async function show(answer: () => Promise<unknown>) {
	const call = vi.fn(async (_plugin: string, action: string) => {
		if (action !== "upcomingMeetings") throw new Error(`unexpected ${action}`);
		return answer();
	});
	const screen = await render(Provide, {
		props: {
			runtime: runtimeWith(call) as never,
			scope: "builtin:meetings",
			target: UpcomingMeetingsWidget as never,
			props: {},
		},
	});
	return { call, screen };
}

describe("UpcomingMeetingsWidget", () => {
	it("lists the upcoming meetings with their date, title, location and a link for a reader of the internal parts", async () => {
		const { call, screen } = await show(async () => ({
			meetings: [
				{
					meetingId: "N-4",
					date: "2027-02-01 19:00",
					title: "Budget",
					location: "Room 2",
					protocolId: "planned-1",
					slug: "board-2027-02",
				},
			],
		}));
		await expect
			.element(screen.getByRole("heading", { name: "Next meetings" }))
			.toBeInTheDocument();
		await expect
			.element(screen.getByText("2027-02-01 19:00"))
			.toBeInTheDocument();
		await expect.element(screen.getByText(/Budget/)).toBeInTheDocument();
		await expect.element(screen.getByText(/Room 2/)).toBeInTheDocument();
		await expect
			.element(screen.getByRole("link", { name: "Open the planned protocol" }))
			.toHaveAttribute("href", "/protocols/board-2027-02");
		expect(call).toHaveBeenCalledWith(
			"builtin:meetings",
			"upcomingMeetings",
			{},
		);
		await expectNoAxeViolations(screen.container);
	});

	it("lists a meeting without a link when the planned protocol is not shown to the reader", async () => {
		const { screen } = await show(async () => ({
			meetings: [{ meetingId: "N-5", date: "2027-03-01" }],
		}));
		await expect.element(screen.getByText("2027-03-01")).toBeInTheDocument();
		await expect
			.element(screen.getByRole("link", { name: "Open the planned protocol" }))
			.not.toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("shows a title without a location, and a location without a title", async () => {
		const { screen } = await show(async () => ({
			meetings: [
				{ meetingId: "N-6", date: "2027-04-01", title: "Plans" },
				{ meetingId: "N-7", date: "2027-05-01", location: "Room 4" },
			],
		}));
		await expect.element(screen.getByText(/Plans/)).toBeInTheDocument();
		await expect.element(screen.getByText(/Room 4/)).toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("shows a meeting that has only its date", async () => {
		const { screen } = await show(async () => ({
			meetings: [{ meetingId: "N-8", date: "2027-06-01" }],
		}));
		await expect.element(screen.getByText("2027-06-01")).toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("says so when no meeting is upcoming", async () => {
		const { screen } = await show(async () => ({ meetings: [] }));
		await expect
			.element(screen.getByText("No meeting is planned."))
			.toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("says that the meetings could not be loaded when the action fails", async () => {
		const { screen } = await show(async () => {
			throw new Error("refused");
		});
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("The meetings could not be loaded.");
		await expectNoAxeViolations(screen.container);
	});

	it("offers the online meeting as a link when the meeting has a URL", async () => {
		const { screen } = await show(async () => ({
			meetings: [
				{
					meetingId: "N-7",
					date: "2027-03-01",
					url: "https://meet.example.org/room",
				},
			],
		}));
		await expect
			.element(screen.getByRole("link", { name: "Join online" }))
			.toHaveAttribute("href", "https://meet.example.org/room");
		await expectNoAxeViolations(screen.container);
	});
});
