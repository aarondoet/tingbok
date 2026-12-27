import { describe, expect, it, vi } from "vitest";
import "../../../app.css";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { mountPluginComponent } from "../../../../tests/helpers/plugin-client/mount.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import peopleClient from "../people/client.ts";
import type { MotionViewData } from "./actions.ts";
import client from "./client.ts";
import MotionView from "./MotionView.svelte";
import { anna } from "./testing.ts";

vi.mock("./i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: texts } = await import("./messages/en.json");
	return englishSamples(texts);
});

vi.mock("../people/i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: texts } = await import("../people/messages/en.json");
	return englishSamples(texts);
});

useLocale("en");

const mount = (data: MotionViewData, body = "Buy a shed\n") =>
	mountPluginComponent({
		pluginId: "builtin:motions",
		entry: client,
		target: MotionView,
		props: {
			lang: "motion",
			protocolId: "p-1",
			version: "public",
			attributes: {},
			body,
			data,
		},
		answers: {},
		enabled: [{ pluginId: "builtin:people", entry: peopleClient }],
	});

describe("a motion where a protocol is read", () => {
	it("shows its number, status, text, proposers, category and votes, and asks the server nothing", async () => {
		await forEachPointer(async () => {
			const { screen, call } = await mount({
				id: "M-4",
				linked: true,
				status: "accepted",
				rationale: "Two thirds were not needed.",
				votes: "2/1/0",
				weightedVotes: "3/1/0",
				category: { key: "simple", label: "Simple majority", isDefault: false },
				proposers: [anna, { written: "Stranger" }],
			});
			await expect
				.element(screen.getByRole("link", { name: /M-4/ }))
				.toHaveAttribute("href", "/x/builtin/motions/M-4");
			const text = screen.container.textContent!;
			for (const part of [
				"Accepted",
				"Two thirds were not needed.",
				"Buy a shed",
				"Anna",
				"Stranger",
				"Simple majority",
			]) {
				expect(text).toContain(part);
			}
			expect(screen.container.querySelector("button, input, form")).toBeNull();
			expect(call).not.toHaveBeenCalled();
			await expectNoAxeViolationsInBothThemes(screen.container);
			await screen.unmount();
		});
	});

	it("links no page for a reader who may not open it", async () => {
		const { screen } = await mount({ id: "M-4", linked: false, proposers: [] });
		expect(screen.container.textContent).toContain("M-4");
		expect(screen.container.querySelector("a")).toBeNull();
	});

	it("is a new motion without a number, a text or a vote", async () => {
		const { screen } = await mount({ proposers: [] }, "\n");
		await expect
			.element(screen.getByRole("group", { name: "New motion" }))
			.toBeInTheDocument();
		expect(screen.container.querySelectorAll("p")).toHaveLength(1);
	});
});
