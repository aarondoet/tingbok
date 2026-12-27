/* The parts of motions that other plugins show, replace and add to. */
import { defineClient } from "@tingbok/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import PropsProbe from "../../../../tests/helpers/plugin-client/PropsProbe.svelte";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import client from "./client.ts";
import MotionPage from "./MotionPage.svelte";
import SharedMotion from "./SharedMotion.svelte";
import { motionDto } from "./testing.ts";

vi.mock("./i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: texts } = await import("./messages/en.json");
	return englishSamples(texts);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

const mount = (
	target: unknown,
	get: (input: { id: string }) => unknown,
	props: Record<string, unknown>,
	enabled: { pluginId: string; entry: unknown }[] = [],
) =>
	mountPluginComponent({
		pluginId: "builtin:motions",
		entry: client,
		target: target as typeof MotionPage,
		props,
		answers: { get: get as (input: unknown) => unknown },
		enabled,
	});

const answer = (id: string) => ({
	people: true,
	motion: motionDto({
		id,
		status: "accepted",
		rationale: "Two thirds were not needed.",
		votes: "2/1/0",
	}),
	places: [],
});

describe("a motion on another plugin's page", () => {
	it("shows what the motion says now, with a link to its page", async () => {
		const { screen } = await mount(SharedMotion, ({ id }) => answer(id), {
			id: "M-1",
		});
		await expect
			.element(screen.getByRole("link", { name: "Motion M-1" }))
			.toHaveAttribute("href", "/x/builtin/motions/M-1");
		for (const text of [
			"Buy a shed",
			/Two thirds were not needed\./,
			"2 for, 1 against, 0 abstained",
		]) {
			await expect.element(screen.getByText(text)).toBeVisible();
		}
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});
	});

	it("says when there is no such motion", async () => {
		const { screen } = await mount(
			SharedMotion,
			() => ({ people: true, places: [] }),
			{ id: "M-9" },
		);
		await expect
			.element(screen.getByText(/There is no such motion/))
			.toBeVisible();
	});

	it("shows only the answer to the latest number, and says when loading fails", async () => {
		const calls: PromiseWithResolvers<unknown>[] = [];
		const { screen } = await mount(
			SharedMotion,
			() => {
				const call = Promise.withResolvers<unknown>();
				calls.push(call);
				return call.promise;
			},
			{ id: "M-1" },
		);
		const show = async (id: string) => {
			await screen.rerender({ props: { props: { id } } } as never);
			await settle();
		};
		await show("M-2");
		await show("M-3");
		calls[2]!.resolve(answer("M-3"));
		calls[0]!.resolve({ people: true, places: [] });
		calls[1]!.reject(new Error("no"));
		await expect.element(screen.getByText("Buy a shed")).toBeVisible();
		await settle();
		await expect.element(screen.getByText("Buy a shed")).toBeVisible();
		await show("M-4");
		calls[3]!.reject(new Error("no"));
		await expect
			.element(screen.getByText("This could not be loaded."))
			.toBeVisible();
	});
});

describe("other plugins on a motion's page", () => {
	it("add to it, and replace the card and the counts of its vote", async () => {
		const page = (enabled: Parameters<typeof mount>[3]) =>
			mount(
				MotionPage,
				({ id }) => answer(id),
				{ params: { id: "M-7" } },
				enabled,
			);
		const adding = await page([
			{
				pluginId: "example:adding",
				entry: defineClient(({ ui }) => {
					ui.slot("builtin:motions/motion.page", PropsProbe);
					ui.override("builtin:motions/VoteBar", PropsProbe as never);
				}),
			},
		]);
		await expect
			.element(adding.screen.getByText('{"motionId":"M-7"}'))
			.toBeVisible();
		await expect
			.element(adding.screen.getByText(/"votes":"2\/1\/0"/))
			.toBeVisible();
		await adding.screen.unmount();
		const replacing = await page([
			{
				pluginId: "example:replacing",
				entry: defineClient(({ ui }) => {
					ui.override("builtin:motions/MotionCard", PropsProbe as never);
				}),
			},
		]);
		await expect
			.element(replacing.screen.getByText(/"id":"M-7"/))
			.toBeVisible();
		expect(replacing.screen.getByText("Buy a shed").query()).toBeNull();
	});
});
