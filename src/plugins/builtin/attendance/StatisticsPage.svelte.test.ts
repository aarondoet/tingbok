import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import StatisticsPage from "./StatisticsPage.svelte";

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

const board = { id: "t-1", name: "Board", shortName: "bd" };
const figures = {
	protocols: 3,
	people: [
		{
			personId: "P-1",
			displayName: "Anna",
			kind: "member",
			attended: 2,
			rate: 0.5,
			firstAppearance: "2026-01-05",
		},
		{
			personId: "P-2",
			displayName: "Carl",
			kind: "guest",
			attended: 1,
			rate: 0.25,
			firstAppearance: "2026-02-02",
		},
	],
};

/** A fake server: the readable types, the statistics, and a refusal for the actions named. */
function fakeServer(
	options: {
		types?: unknown[] | Error;
		statistics?: unknown | Error;
	} = {},
) {
	const calls: { action: string; input: unknown }[] = [];
	const call = vi.fn(
		async (_plugin: string, action: string, input: unknown) => {
			calls.push({ action, input });
			if (action === "types") {
				const answer = options.types ?? [board];
				if (answer instanceof Error) throw answer;
				return answer;
			}
			if (action === "statistics") {
				const answer = options.statistics ?? figures;
				if (answer instanceof Error) throw answer;
				return answer;
			}
			return undefined;
		},
	);
	return { call, calls };
}

async function show(options: Parameters<typeof fakeServer>[0] = {}) {
	const server = fakeServer(options);
	const runtime = new ClientRuntime(
		[
			{
				id: "builtin:attendance",
				version: "0.1.0",
				manifest: { id: "builtin:attendance", version: "0.1.0" } as never,
				entry: undefined,
			},
		],
		server.call as never,
	);
	const screen = await render(Provide, {
		props: {
			runtime,
			scope: "builtin:attendance",
			target: StatisticsPage as never,
		},
	});
	return { ...server, screen };
}

describe("StatisticsPage", () => {
	it("offers the readable types and shows the figures of the chosen one", async () => {
		const { calls, screen } = await show();
		await expect
			.element(
				screen.getByRole("heading", {
					name: "Attendance statistics",
					level: 1,
				}),
			)
			.toBeVisible();
		await screen.getByRole("button", { name: "Show statistics" }).click();
		await vi.waitFor(() =>
			expect(calls.map((call) => call.action)).toContain("statistics"),
		);
		expect(calls.find((call) => call.action === "statistics")!.input).toEqual({
			meetingType: "t-1",
		});
		await expect
			.element(screen.getByText("Protocols with attendance recorded: 3"))
			.toBeVisible();
		await expect
			.element(screen.getByRole("cell", { name: "Anna" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("cell", { name: "2026-02-02" }))
			.toBeVisible();
	});

	it("sends the chosen period with the statistics", async () => {
		const { calls, screen } = await show();
		await screen.getByLabelText("From").fill("2026-01-01");
		await screen.getByLabelText("To").fill("2026-06-30");
		await screen.getByRole("button", { name: "Show statistics" }).click();
		await vi.waitFor(() =>
			expect(calls.map((call) => call.action)).toContain("statistics"),
		);
		expect(calls.find((call) => call.action === "statistics")!.input).toEqual({
			meetingType: "t-1",
			from: "2026-01-01",
			to: "2026-06-30",
		});
	});

	it("offers every readable type and asks the statistics of the one chosen", async () => {
		const council = { id: "t-2", name: "Council", shortName: "co" };
		const { calls, screen } = await show({ types: [board, council] });
		await expect
			.element(screen.getByRole("combobox", { name: "Meeting type" }))
			.toBeVisible();
		await screen
			.getByRole("combobox", { name: "Meeting type" })
			.selectOptions("t-2");
		await screen.getByRole("button", { name: "Show statistics" }).click();
		await vi.waitFor(() =>
			expect(calls.map((call) => call.action)).toContain("statistics"),
		);
		expect(calls.find((call) => call.action === "statistics")!.input).toEqual({
			meetingType: "t-2",
		});
	});

	it("says so when no meeting type is open to the caller", async () => {
		const { screen } = await show({ types: [] });
		await expect
			.element(screen.getByText("No meeting types are open to you."))
			.toBeVisible();
	});

	it("says so when the period has no attendance", async () => {
		const { screen } = await show({
			statistics: { protocols: 0, people: [] },
		});
		await screen.getByRole("button", { name: "Show statistics" }).click();
		await expect
			.element(screen.getByText("No attendance is recorded for this period."))
			.toBeVisible();
	});

	it("reports a list it cannot load", async () => {
		const { screen } = await show({ types: new Error("refused") });
		await expect
			.element(screen.getByText("The statistics could not be loaded."))
			.toBeVisible();
	});

	it("reports figures that are refused", async () => {
		const { screen } = await show({ statistics: new Error("refused") });
		await screen.getByRole("button", { name: "Show statistics" }).click();
		await expect
			.element(screen.getByText("The statistics could not be loaded."))
			.toBeVisible();
	});

	it("is accessible with figures on the page", async () => {
		const { screen } = await show();
		await screen.getByRole("button", { name: "Show statistics" }).click();
		await expect
			.element(screen.getByRole("cell", { name: "Anna" }))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
	});
});
