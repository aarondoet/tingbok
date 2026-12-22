import { defineClient } from "@tingbok/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import PickerConsumer from "../../../../tests/helpers/plugin-client/PickerConsumer.svelte";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import client from "./client.ts";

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

const CONSUMER = "example:meetings";
const consumer = defineClient(() => undefined);

describe("a plugin that uses the calendar picker", () => {
	it("mounts the picker from the calendar plugin's exports while the plugin is enabled", async () => {
		const { screen, call } = await mountPluginComponent({
			pluginId: CONSUMER,
			entry: consumer,
			target: PickerConsumer,
			answers: {
				calendars: () => [
					{
						id: "work",
						displayName: "Work",
						scope: "user",
						push: true,
						isDefault: true,
					},
				],
			},
			enabled: [{ pluginId: "builtin:calendar", entry: client }],
		});
		await settle();
		await expect
			.element(
				screen.getByRole("combobox", { name: "Calendar for the meeting" }),
			)
			.toHaveValue("work");
		expect(call).toHaveBeenCalledWith("builtin:calendar", "calendars", {});
	});

	it("degrades to a plain note when the calendar plugin is disabled", async () => {
		const { screen, call } = await mountPluginComponent({
			pluginId: CONSUMER,
			entry: consumer,
			target: PickerConsumer,
			answers: {},
		});
		await expect
			.element(
				screen.getByText(
					"Calendars are off, so this meeting is not sent to a calendar.",
				),
			)
			.toBeInTheDocument();
		expect(call).not.toHaveBeenCalled();
	});
});
