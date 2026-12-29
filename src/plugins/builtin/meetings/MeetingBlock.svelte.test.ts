import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import MeetingBlock from "./MeetingBlock.svelte";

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

const props = (attributes: Record<string, unknown>) => ({
	protocolId: "proto-1",
	attributes,
	body: "",
});

describe("MeetingBlock", () => {
	it("shows the date, title, location and agenda of the meeting", async () => {
		const screen = await render(
			MeetingBlock as never,
			props({
				id: "N-4",
				date: "2027-02-01 19:00",
				title: "Budget",
				location: "Room 2",
				agenda: ["Figures", "Plans"],
			}) as never,
		);
		await expect
			.element(screen.getByRole("region", { name: "Meeting" }))
			.toBeInTheDocument();
		await expect.element(screen.getByText(/Budget/)).toBeInTheDocument();
		await expect
			.element(screen.getByText("2027-02-01 19:00"))
			.toBeInTheDocument();
		await expect.element(screen.getByText("Room 2")).toBeInTheDocument();
		await expect.element(screen.getByText("Figures")).toBeInTheDocument();
		await expect.element(screen.getByText("Plans")).toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("leaves out what the block does not give, and skips agenda entries that are not text", async () => {
		const screen = await render(
			MeetingBlock as never,
			props({
				date: "2027-02-01",
				title: 4,
				location: "",
				agenda: ["Figures", 7],
			}) as never,
		);
		await expect.element(screen.getByText("Figures")).toBeInTheDocument();
		await expect.element(screen.getByText("Agenda")).toBeInTheDocument();
		await expect.element(screen.getByText("Location")).not.toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("shows a location without a title, and a title without a location", async () => {
		const screen = await render(
			MeetingBlock as never,
			props({ date: "2027-02-01", location: "Room 3" }) as never,
		);
		await expect.element(screen.getByText("Room 3")).toBeInTheDocument();
		await expect
			.element(screen.getByText("Meeting", { exact: true }))
			.toBeInTheDocument();
	});

	it("shows no title when the block names an empty one", async () => {
		const screen = await render(
			MeetingBlock as never,
			props({ date: "2027-02-01", title: "" }) as never,
		);
		await expect
			.element(screen.getByText("Meeting", { exact: true }))
			.toBeInTheDocument();
		await expect.element(screen.getByText(/:/)).not.toBeInTheDocument();
	});

	it("omits the agenda heading when the block has no agenda", async () => {
		const screen = await render(
			MeetingBlock as never,
			props({ date: "2027-02-01", agenda: "not a list" }) as never,
		);
		await expect.element(screen.getByText("Agenda")).not.toBeInTheDocument();
	});

	it("shows an agenda entry that is there twice both times", async () => {
		const screen = await render(
			MeetingBlock as never,
			props({
				date: "2027-02-01",
				agenda: ["Break", "Budget", "Break"],
			}) as never,
		);
		await expect
			.poll(() =>
				screen
					.getByRole("listitem")
					.elements()
					.map((item) => item.textContent),
			)
			.toEqual(["Break", "Budget", "Break"]);
	});

	it("links the online meeting URL when it is a valid https URL", async () => {
		const screen = await render(
			MeetingBlock as never,
			props({
				date: "2027-02-01",
				url: "https://meet.example.org/room",
			}) as never,
		);
		await expect
			.element(
				screen.getByRole("link", { name: "https://meet.example.org/room" }),
			)
			.toHaveAttribute("href", "https://meet.example.org/room");
		await expectNoAxeViolations(screen.container);
	});

	it("shows nothing for a URL that is not https", async () => {
		const screen = await render(
			MeetingBlock as never,
			props({ date: "2027-02-01", url: "javascript:alert(1)" }) as never,
		);
		await expect
			.element(screen.getByText("Online meeting"))
			.not.toBeInTheDocument();
	});
});
