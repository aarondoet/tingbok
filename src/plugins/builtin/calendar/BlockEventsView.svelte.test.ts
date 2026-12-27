import { describe, expect, it, vi } from "vitest";
import "../../../app.css";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { mountPluginComponent } from "../../../../tests/helpers/plugin-client/mount.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import BlockEventsView from "./BlockEventsView.svelte";
import client from "./client.ts";
import type { EventsViewData } from "./types.ts";

vi.mock("./i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: texts } = await import("./messages/english.ts");
	return englishSamples(texts);
});

useLocale("en");

const mount = (data: EventsViewData, body = "") =>
	mountPluginComponent({
		pluginId: "builtin:calendar",
		entry: client,
		target: BlockEventsView,
		props: {
			lang: "calendar",
			protocolId: "p-1",
			version: "public",
			attributes: {},
			body,
			data,
		},
		answers: {},
	});

const CAPTURED = "- 2027-03-02 Offsite (Office)\n- 2027-03-09 Fair\n";

describe("a calendar block where a protocol is read", () => {
	it("shows the events the server loaded instead of the captured list", async () => {
		await forEachPointer(async () => {
			const { screen, call } = await mount(
				{
					events: [
						{
							id: "e1",
							title: "Open house",
							start: "2027-03-01",
							allDay: true,
							calendar: { name: "Office", scope: "shared" },
							flagged: false,
						},
					],
				},
				CAPTURED,
			);
			await expect.element(screen.getByText("Open house")).toBeInTheDocument();
			expect(screen.container.textContent).not.toContain("Offsite");
			expect(call).not.toHaveBeenCalled();
			await expectNoAxeViolationsInBothThemes(screen.container);
			await screen.unmount();
		});
	});

	it("shows the captured list otherwise", async () => {
		const { screen } = await mount({}, CAPTURED);
		expect(
			[...screen.container.querySelectorAll("li")].map((li) => li.textContent),
		).toEqual(["2027-03-02 Offsite (Office)", "2027-03-09 Fair"]);
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("says when nothing was captured", async () => {
		const { screen } = await mount({});
		expect(screen.container.querySelector("li")).toBeNull();
		expect(screen.container.querySelectorAll("p")).toHaveLength(2);
	});
});
