import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { mountPluginComponent } from "../../../../tests/helpers/plugin-client/mount.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import client from "./client.ts";
import CalendarBadge from "./CalendarBadge.svelte";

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

describe("CalendarBadge", () => {
	it("names the calendar and its scope in text", async () => {
		const { screen } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: CalendarBadge,
			props: { name: "Office", scope: "shared" },
			answers: {},
		});
		await expect
			.element(screen.getByText("Office · Shared"))
			.toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("names a calendar of the user's own account", async () => {
		const { screen } = await mountPluginComponent({
			pluginId: "builtin:calendar",
			entry: client,
			target: CalendarBadge,
			props: { name: "Work", scope: "user" },
			answers: {},
		});
		await expect
			.element(screen.getByText("Work · Your calendar"))
			.toBeInTheDocument();
	});
});
