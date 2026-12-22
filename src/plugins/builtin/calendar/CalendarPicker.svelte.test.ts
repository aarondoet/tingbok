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
import CalendarPicker from "./CalendarPicker.svelte";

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
	{
		id: "office",
		displayName: "Office",
		scope: "shared",
		push: true,
		isDefault: false,
	},
];

function mount(calendars: unknown, props: Record<string, unknown> = {}) {
	return mountPluginComponent({
		pluginId: "builtin:calendar",
		entry: client,
		target: CalendarPicker,
		props,
		answers: {
			calendars: () => calendars,
		},
	});
}

describe("CalendarPicker", () => {
	it("offers the calendars that receive events, named with their scope, and selects the default", async () => {
		const { screen, call } = await mount(CALENDARS, { label: "Calendar" });
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "calendars", {}),
		);
		await settle();
		const select = (await screen
			.getByRole("combobox", { name: "Calendar" })
			.element()) as HTMLSelectElement;
		expect(select.value).toBe("work");
		const texts = [...select.options].map((option) =>
			option.textContent?.trim(),
		);
		expect(texts).toEqual(["Work (Your calendar)", "Office (Shared)"]);
		await expectNoAxeViolations(screen.container);
	});

	it("offers every calendar when it is not limited to writable ones", async () => {
		const { screen } = await mount(CALENDARS, {
			label: "Calendar",
			writable: false,
		});
		await settle();
		const select = (await screen
			.getByRole("combobox", { name: "Calendar" })
			.element()) as HTMLSelectElement;
		expect([...select.options].map((option) => option.value)).toEqual([
			"work",
			"family",
			"office",
		]);
	});

	it("keeps the value a caller gave, when that calendar exists", async () => {
		const { screen } = await mount(CALENDARS, {
			label: "Calendar",
			value: "office",
		});
		await settle();
		const select = (await screen
			.getByRole("combobox", { name: "Calendar" })
			.element()) as HTMLSelectElement;
		expect(select.value).toBe("office");
	});

	it("says so when there is no calendar to write to", async () => {
		const { screen } = await mount([]);
		await expect
			.element(
				screen.getByText(
					"No calendar is available yet. Connect a calendar account first.",
				),
			)
			.toBeInTheDocument();
	});

	it("names a failure to read the calendars in an alert", async () => {
		const { screen } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: CalendarPicker,
			answers: {
				calendars: () => {
					throw refusal(m.error_sign_in_required());
				},
			},
		});
		await expect
			.element(screen.getByText("The calendars could not be loaded."))
			.toBeInTheDocument();
	});

	it("offers only the shared calendars when it is limited to them", async () => {
		const { screen } = await mount(CALENDARS, {
			label: "Calendar",
			writable: false,
			shared: true,
		});
		await settle();
		const select = (await screen
			.getByRole("combobox", { name: "Calendar" })
			.element()) as HTMLSelectElement;
		expect([...select.options].map((option) => option.value)).toEqual([
			"office",
		]);
	});
});
