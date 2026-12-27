import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import client from "./client.ts";
import SearchAdminPanel from "./SearchAdminPanel.svelte";
import texts from "./messages/en.json";

vi.mock("@tingbok/plugin-sdk/i18n", async (importOriginal) => {
	const original =
		await importOriginal<typeof import("@tingbok/plugin-sdk/i18n")>();
	return {
		...original,
		messageByKey: (key: string) =>
			key === "builtin:search/known"
				? () => "Known kind"
				: original.messageByKey(key),
	};
});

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

const overview = {
	kinds: [
		{
			id: "builtin:people/person",
			label: "builtin:people/person",
			entries: 3,
		},
	],
	rebuiltAt: "2026-12-01T10:00:00Z",
};

const mount = (
	answers: Parameters<typeof mountPluginComponent>[0]["answers"],
) =>
	mountPluginComponent({
		pluginId: "builtin:search",
		entry: client,
		target: SearchAdminPanel,
		props: {},
		answers,
	});

describe("the search index's admin panel", () => {
	it("lists the entries per kind and the time of the last rebuild", async () => {
		const { screen } = await mount({ overview: () => overview });
		await settle();
		await expect
			.element(screen.getByText("Last rebuild: 2026-12-01T10:00:00Z"))
			.toBeVisible();
		await expect
			.element(screen.getByRole("columnheader", { name: "Entries" }))
			.toBeVisible();
		await expect.element(screen.getByRole("cell", { name: "3" })).toBeVisible();
	});

	it("says how many attachments were read when a plugin reads their text", async () => {
		const { screen } = await mount({
			overview: () => ({ ...overview, attachments: { read: 7, failed: 2 } }),
		});
		await settle();
		await expect
			.element(
				screen.getByText(
					"Text of attachments: 7 read, 2 failed. A rebuild tries the failed ones again.",
				),
			)
			.toBeVisible();
	});

	it("starts a rebuild and says so", async () => {
		const rebuild = vi.fn(() => ({ started: true }));
		const { screen } = await mount({ overview: () => overview, rebuild });
		await settle();
		await screen.getByRole("button", { name: "Rebuild index" }).click();
		await settle();
		expect(rebuild).toHaveBeenCalledOnce();
		await expect
			.element(
				screen.getByText(
					"The rebuild has started. The counts update when it has finished.",
				),
			)
			.toBeVisible();
	});

	it("explains an index that was never rebuilt and a list without kinds", async () => {
		const { screen } = await mount({
			overview: () => ({ kinds: [], rebuiltAt: undefined }),
		});
		await settle();
		await expect
			.element(screen.getByText("The index has never been rebuilt."))
			.toBeVisible();
		await expect
			.element(screen.getByText("No kinds are registered yet."))
			.toBeVisible();
	});

	it("shows a failure when the overview cannot be read", async () => {
		const { screen } = await mount({
			overview: () => {
				throw new Error("down");
			},
		});
		await settle();
		await expect.element(screen.getByText(texts.failed)).toBeVisible();
	});

	it("says it is loading until the overview arrives", async () => {
		const { screen } = await mount({
			overview: () => new Promise<never>(() => {}),
		});
		await expect.element(screen.getByText(texts.loading)).toBeVisible();
	});

	it("shows a failure when a rebuild cannot be started", async () => {
		const { screen } = await mount({
			overview: () => overview,
			rebuild: () => {
				throw new Error("down");
			},
		});
		await settle();
		await screen.getByRole("button", { name: "Rebuild index" }).click();
		await settle();
		await expect.element(screen.getByText(texts.failed)).toBeVisible();
	});

	it("reads a kind label that has a message as that message", async () => {
		const { screen } = await mount({
			overview: () => ({
				kinds: [
					{
						id: "builtin:search/known",
						label: "builtin:search/known",
						entries: 1,
					},
				],
				rebuiltAt: undefined,
			}),
		});
		await settle();
		await expect.element(screen.getByText("Known kind")).toBeVisible();
	});

	it("has no accessibility violations in light and dark themes", async () => {
		await mount({ overview: () => overview });
		await settle();
		await expectNoAxeViolationsInBothThemes(document.body);
	});
});
