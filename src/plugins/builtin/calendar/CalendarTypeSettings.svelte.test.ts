import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../app.css";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import {
	type Answers,
	mountPluginComponent,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { refusal } from "../../../../tests/helpers/plugin-client/refusal.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import CalendarTypeSettings from "./CalendarTypeSettings.svelte";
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

/** Mounts the section in a form that keeps the registered save. */
async function mount(answers: Answers = {}) {
	const unregister = vi.fn();
	const registerSave = vi.fn<TypeFormSectionProps["registerSave"]>(
		() => unregister,
	);
	const mounted = await mountPluginComponent({
		pluginId: "builtin:calendar",
		entry: client,
		target: CalendarTypeSettings,
		props: { typeId: "board", registerSave },
		answers: {
			typeSettings: () => ({ sharedCalendarId: "office" }),
			sharedCalendarNames: () => [
				{ id: "office", displayName: "Office", push: true },
				{ id: "team", displayName: "Team", push: true },
			],
			saveTypeSettings: () => ({}),
			...answers,
		},
	});
	const save = async () => {
		await vi.waitFor(() => expect(registerSave).toHaveBeenCalledTimes(1));
		return registerSave.mock.calls[0]![0]();
	};
	return { ...mounted, save, registerSave, unregister };
}

describe("the shared calendar of a meeting type", () => {
	it("shows the stored calendar, accessible with mouse and touch, and saves another one with the form", async () => {
		const { screen, call, save, unregister } = await mount();
		const choice = screen.getByRole("combobox", { name: "Shared calendar" });
		await expect.element(choice).toHaveValue("office");
		await expect.element(choice).toBeEnabled();
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});
		await choice.selectOptions("team");
		expect(await save()).toBe(true);
		expect(call).toHaveBeenLastCalledWith(
			"builtin:calendar",
			"saveTypeSettings",
			{ typeId: "board", sharedCalendarId: "team" },
		);
		await expect
			.element(screen.getByText("The calendar settings were saved."))
			.toBeVisible();
		await screen.unmount();
		expect(unregister).toHaveBeenCalledTimes(1);
	});

	it("says why the calendar was refused", async () => {
		const { screen, save } = await mount({
			saveTypeSettings: () => {
				throw refusal(m.error_calendar_not_found());
			},
		});
		expect(await save()).toBe(false);
		await expect
			.element(screen.getByText("That calendar is not available to you."))
			.toBeVisible();
	});

	it("says that it loads, and registers no save when the settings could not be loaded", async () => {
		let refuse: (reason: unknown) => void = () => {};
		const { screen, registerSave } = await mount({
			typeSettings: () => new Promise((_, reject) => (refuse = reject)),
		});
		await expect
			.element(screen.getByText("Loading the calendar settings…"))
			.toBeVisible();
		refuse(new Error("no"));
		await expect
			.element(screen.getByText("The calendar settings could not be loaded."))
			.toBeVisible();
		expect(registerSave).not.toHaveBeenCalled();
	});
});
