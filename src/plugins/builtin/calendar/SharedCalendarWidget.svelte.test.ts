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
import SharedCalendarWidget from "./SharedCalendarWidget.svelte";

vi.mock("./i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: messages } = await import("./messages/en.json");
	return englishSamples(messages);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

const SHARED = [
	{
		id: "shared-1",
		label: "Office",
		serverUrl: "https://office.example.org/",
		username: "office",
		calendars: [
			{ id: "office", displayName: "Office", push: true },
			{ id: "quiet", displayName: "Quiet", push: false },
		],
	},
];

async function mount(
	value: string,
	answers: Record<string, (input: unknown) => unknown> = {},
) {
	const onchange = vi.fn();
	const mounted = await mountPluginComponent({
		pluginId: "builtin:calendar",
		entry: client,
		target: SharedCalendarWidget,
		props: { value, label: "Shared calendar", onchange },
		answers: { sharedAccounts: () => SHARED, ...answers },
	});
	return { ...mounted, onchange };
}

describe("SharedCalendarWidget", () => {
	it("offers None and the shared calendars that receive events, with the stored one chosen", async () => {
		const { screen } = await mount("office");
		await settle();
		const choice = screen.getByRole("combobox", { name: "Shared calendar" });
		await expect.element(choice).toHaveValue("office");
		await expect
			.element(screen.getByRole("option", { name: "None" }))
			.toBeInTheDocument();
		expect(screen.getByRole("option", { name: "Quiet" }).query()).toBeNull();
		await expectNoAxeViolations(screen.container);
	});

	it("reports the chosen calendar, and an empty text for None", async () => {
		const { screen, onchange } = await mount("office");
		await settle();
		await screen
			.getByRole("combobox", { name: "Shared calendar" })
			.selectOptions("");
		await vi.waitFor(() => expect(onchange).toHaveBeenCalledWith(""));
	});

	it("says there is no shared account to choose from", async () => {
		const { screen } = await mount("", { sharedAccounts: () => [] });
		await settle();
		await expect
			.element(
				screen.getByText("No shared calendar. Add a shared account first."),
			)
			.toBeInTheDocument();
	});

	it("names the reason when the list of shared calendars cannot be loaded", async () => {
		const { screen } = await mount("", {
			sharedAccounts: () => {
				throw refusal(m.error_calendar_not_found());
			},
		});
		await settle();
		await expect
			.element(screen.getByText("That calendar is not available to you."))
			.toBeInTheDocument();
	});
});
