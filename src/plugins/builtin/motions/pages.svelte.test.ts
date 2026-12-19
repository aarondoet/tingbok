import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import {
	expectNoAxeViolations,
	expectNoAxeViolationsInBothThemes,
} from "../../../../tests/helpers/axe.ts";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import peopleClient from "../people/client.ts";
import client from "./client.ts";
import MotionCategories from "./MotionCategories.svelte";
import MotionPage from "./MotionPage.svelte";
import MotionsPage from "./MotionsPage.svelte";
import MotionTypeSettings from "./MotionTypeSettings.svelte";
import { anna, motionDto, placeDto } from "./testing.ts";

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

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

const fail = () => {
	throw new Error("no");
};

const mount = (
	target: unknown,
	answers: Record<string, (input: unknown) => unknown>,
	props: Record<string, unknown> = {},
	people = true,
) =>
	mountPluginComponent({
		pluginId: "builtin:motions",
		entry: client,
		target: target as typeof MotionsPage,
		props,
		answers,
		enabled: people
			? [{ pluginId: "builtin:people", entry: peopleClient }]
			: [],
	});

describe("All motions", () => {
	const listed = {
		people: true,
		categories: [{ key: "simple", label: "Simple majority" }],
		types: [{ id: "board", name: "Board", undecided: 1 }],
		motions: [
			motionDto({
				draft: true,
				proposers: [anna],
				category: { key: "gone", isDefault: false },
				votes: "M/0/1",
			}),
			motionDto({ id: "M-2", status: "accepted", appearances: 2 }),
		],
	};

	it("lists the motions with the undecided counts and filters them", async () => {
		const { screen, call } = await mount(MotionsPage, { list: () => listed });
		await expect
			.element(screen.getByRole("link", { name: "Motion M-1" }))
			.toHaveAttribute("href", "/x/builtin/motions/M-1");
		await expect.element(screen.getByText("Category: gone")).toBeVisible();
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});

		await screen.getByRole("button", { name: "Board: 1 undecided" }).click();
		await settle();
		expect(call.mock.lastCall![2]).toEqual({
			status: "undecided",
			typeId: "board",
		});

		await screen
			.getByRole("combobox", { name: "Meeting type" })
			.selectOptions("board");
		await screen
			.getByRole("combobox", { name: "Status" })
			.selectOptions("undecided");
		await screen
			.getByRole("combobox", { name: "Category" })
			.selectOptions("simple");
		await screen.getByRole("textbox", { name: "Proposed by" }).fill("anna");
		await screen.getByRole("button", { name: "Filter" }).click();
		await settle();
		expect(call.mock.lastCall![2]).toEqual({
			status: "undecided",
			typeId: "board",
			category: "simple",
			proposer: "anna",
		});
	});

	it.each(["answer", "failure"])(
		"ignores the %s of a filter that was overtaken",
		async (kind) => {
			let settleFirst!: () => void;
			const first = new Promise((resolve, reject) => {
				settleFirst = () =>
					kind === "answer"
						? resolve({ ...listed, types: [], motions: [] })
						: reject(new Error("no"));
			});
			let asked = 0;
			const { screen } = await mount(MotionsPage, {
				list: () => (++asked === 1 ? first : listed),
			});
			await screen.getByRole("button", { name: "Filter" }).click();
			await expect
				.element(screen.getByRole("link", { name: "Motion M-1" }))
				.toBeVisible();
			settleFirst();
			await settle();
			expect(screen.getByText("No motions.").query()).toBeNull();
			expect(screen.getByText("This could not be loaded.").query()).toBeNull();
		},
	);

	it("says that there are none, and when it cannot load", async () => {
		const empty = await mount(MotionsPage, {
			list: () => ({ ...listed, types: [], motions: [] }),
		});
		await expect.element(empty.screen.getByText("No motions.")).toBeVisible();
		await empty.screen.unmount();
		const { screen } = await mount(MotionsPage, { list: fail });
		await expect
			.element(screen.getByText("This could not be loaded."))
			.toBeVisible();
	});
});

describe("a motion's page", () => {
	const places = [
		placeDto({
			sheet: true,
			agendaTitle: "Garden",
			agendaAnchor: "garden",
			status: "accepted",
			votes: "2/0/0",
		}),
		placeDto({
			protocolId: "p-2",
			slug: "board-2",
			title: "Next meeting",
			kind: "reference",
			internal: true,
			draft: true,
		}),
	];

	it("shows the motion and every protocol it appears in", async () => {
		const { screen } = await mount(
			MotionPage,
			{
				get: () => ({
					people: false,
					motion: motionDto({
						status: "accepted",
						draft: true,
						proposers: [{ written: "anna" }],
						category: { key: "simple", label: "Simple", isDefault: true },
						votes: "2/0/0",
					}),
					places,
				}),
			},
			{ params: { id: "M-1" } },
			false,
		);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Motion M-1" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "Board meeting" }))
			.toHaveAttribute("href", "/protocols/board-1#garden");
		await expect
			.element(
				screen.getByRole("link", {
					name: "Decision sheet of 2026-03-02 (PDF)",
				}),
			)
			.toHaveAttribute(
				"href",
				"/api/v1/plugins/builtin/motions/sheets/p-1/M-1",
			);
		await expect
			.element(screen.getByText(/Enable builtin:people/))
			.toBeVisible();
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});
	});

	it("leaves out what the motion does not have", async () => {
		const { screen } = await mount(
			MotionPage,
			{
				get: () => ({
					people: true,
					motion: motionDto(),
					places: [placeDto()],
				}),
			},
			{ params: { id: "M-1" } },
		);
		await expect.element(screen.getByText("Buy a shed")).toBeVisible();
		expect(screen.getByText(/abstained|Category|Draft/).query()).toBeNull();
	});

	it.each(["answer", "failure"])(
		"ignores the %s for a motion the reader has left",
		async (kind) => {
			let settleFirst!: () => void;
			const first = new Promise((resolve, reject) => {
				settleFirst = () =>
					kind === "answer"
						? resolve({ people: true, places: [] })
						: reject(new Error("no"));
			});
			const { screen } = await mount(
				MotionPage,
				{
					get: (input) =>
						(input as { id: string }).id === "M-1"
							? first
							: { people: true, motion: motionDto(), places: [] },
				},
				{ params: { id: "M-1" } },
			);
			await screen.rerender({ props: { props: { params: { id: "M-2" } } } });
			await expect.element(screen.getByText("Buy a shed")).toBeVisible();
			settleFirst();
			await settle();
			await expect.element(screen.getByText("Buy a shed")).toBeVisible();
		},
	);

	it.each([
		["There is no such motion", () => ({ people: true, places: [] })],
		["This could not be loaded.", fail],
	])("says %s", async (message, get) => {
		const { screen } = await mount(
			MotionPage,
			{ get },
			{ params: { id: "M-9" } },
		);
		await expect.element(screen.getByText(new RegExp(message))).toBeVisible();
	});
});

describe("the meeting type section", () => {
	const settings = {
		people: true,
		categories: [
			{ key: "simple", label: "Simple majority", majorityPlaceholder: true },
		],
		defaultCategory: "gone",
		allowMajorityPlaceholder: false,
		proposerGroup: { groupId: "G-1" },
	};
	const groups = () => [{ groupId: "G-1", displayName: "Executive" }];

	/** A form that keeps the section's registered save, as the meeting type form does. */
	const form = () => {
		const saves: (() => Promise<boolean>)[] = [];
		const unregister = vi.fn();
		const registerSave = vi.fn((save: () => Promise<boolean>) => {
			saves.push(save);
			return unregister;
		});
		return { saves, unregister, registerSave };
	};

	it("registers a save of the section, with no button of its own", async () => {
		const { registerSave, saves } = form();
		const { screen, call } = await mount(
			MotionTypeSettings,
			{
				typeSettings: () => settings,
				listGroups: groups,
				saveTypeSettings: () => ({ unknownCategory: false }),
			},
			{ typeId: "board", registerSave },
		);
		await expect
			.element(screen.getByRole("combobox", { name: "Default category" }))
			.toHaveValue("gone");
		expect(screen.getByRole("button").query()).toBeNull();
		await expectNoAxeViolations(screen.container);
		await vi.waitFor(() => expect(saves).toHaveLength(1));
		expect(call).not.toHaveBeenCalledWith(
			"builtin:motions",
			"saveTypeSettings",
			expect.anything(),
		);
	});

	it("saves the default category, the placeholder and the group when the form saves", async () => {
		const { registerSave, saves } = form();
		const { screen, call } = await mount(
			MotionTypeSettings,
			{
				typeSettings: () => settings,
				listGroups: groups,
				saveTypeSettings: () => ({ unknownCategory: false }),
			},
			{ typeId: "board", registerSave },
		);
		const select = screen.getByRole("combobox", { name: "Default category" });
		await expect.element(select).toHaveValue("gone");
		await expect
			.element(screen.getByRole("combobox", { name: "Who may propose" }))
			.toHaveValue("Executive");
		await select.selectOptions("simple");
		await screen
			.getByRole("checkbox", { name: "Allow the majority placeholder M" })
			.click();
		await vi.waitFor(() => expect(saves).toHaveLength(1));
		expect(await saves[0]!()).toBe(true);
		await expect.element(screen.getByText("Saved.")).toBeVisible();
		expect(call).toHaveBeenLastCalledWith(
			"builtin:motions",
			"saveTypeSettings",
			{
				typeId: "board",
				defaultCategory: "simple",
				allowMajorityPlaceholder: true,
				proposerGroup: "G-1",
			},
		);
	});

	it("sends the group picked from the registry", async () => {
		const { registerSave, saves } = form();
		const { screen, call } = await mount(
			MotionTypeSettings,
			{
				typeSettings: () => ({ ...settings, proposerGroup: undefined }),
				pickPeople: () => ({
					people: [],
					groups: [{ groupId: "G-2", handle: "board", displayName: "Board" }],
				}),
				listGroups: () => [
					{ groupId: "G-2", handle: "board", displayName: "Board" },
				],
				saveTypeSettings: () => ({ unknownCategory: false }),
			},
			{ typeId: "board", registerSave },
		);
		await screen.getByRole("combobox", { name: "Who may propose" }).fill("boa");
		await screen.getByRole("option", { name: /Board/ }).click();
		await vi.waitFor(() => expect(saves).toHaveLength(1));
		expect(await saves[0]!()).toBe(true);
		await expect.element(screen.getByText("Saved.")).toBeVisible();
		expect(call.mock.lastCall![2]).toMatchObject({ proposerGroup: "G-2" });
	});

	it.each([
		["does not exist any more", () => ({ unknownCategory: true }), true],
		["Saving failed.", fail, false],
	])("says %s", async (message, save, saved) => {
		const { registerSave, saves } = form();
		const { screen } = await mount(
			MotionTypeSettings,
			{
				typeSettings: () => ({
					...settings,
					people: false,
					defaultCategory: undefined,
					proposerGroup: undefined,
				}),
				saveTypeSettings: save,
			},
			{ typeId: "board", registerSave },
			false,
		);
		await vi.waitFor(() => expect(saves).toHaveLength(1));
		expect(await saves[0]!()).toBe(saved);
		await expect.element(screen.getByText(new RegExp(message))).toBeVisible();
	});

	it("registers nothing while its settings load or when they cannot", async () => {
		const loading = form();
		const unloaded = await mount(
			MotionTypeSettings,
			{ typeSettings: fail },
			{ typeId: "board", registerSave: loading.registerSave },
		);
		await expect
			.element(unloaded.screen.getByText("This could not be loaded."))
			.toBeVisible();
		expect(loading.registerSave).not.toHaveBeenCalled();
		await unloaded.screen.unmount();
	});

	it("takes its save back when it leaves the form", async () => {
		const { registerSave, saves, unregister } = form();
		const { screen } = await mount(
			MotionTypeSettings,
			{ typeSettings: () => settings, listGroups: groups },
			{ typeId: "board", registerSave },
		);
		await vi.waitFor(() => expect(saves).toHaveLength(1));
		await screen.unmount();
		expect(unregister).toHaveBeenCalledTimes(1);
	});

	it("names a group it cannot read plainly, and says when it cannot load", async () => {
		const unnamed = await mount(
			MotionTypeSettings,
			{ typeSettings: () => settings, listGroups: fail },
			{ typeId: "board", registerSave: form().registerSave },
		);
		await expect
			.element(
				unnamed.screen.getByRole("combobox", { name: "Who may propose" }),
			)
			.toHaveValue("The chosen group");
		await unnamed.screen.unmount();
		const { screen } = await mount(
			MotionTypeSettings,
			{ typeSettings: fail },
			{ typeId: "board", registerSave: form().registerSave },
		);
		await expect
			.element(screen.getByText("This could not be loaded."))
			.toBeVisible();
	});
});

describe("the vote categories", () => {
	const stored = {
		categories: [
			{
				key: "simple",
				label: "Simple majority",
				rule: {
					basis: "cast",
					threshold: { num: 1, den: 2, strict: true },
					abstentions: "ignore",
				},
				autoApply: false,
			},
		],
	};

	it("adds, edits and saves categories, and names the invalid ones", async () => {
		const { screen, call } = await mount(MotionCategories, {
			categories: () => stored,
			saveCategories: () => ({ inUse: [] }),
		});
		await screen.getByRole("button", { name: "Add category" }).click();
		await screen.getByRole("button", { name: "Save categories" }).click();
		await expect.element(screen.getByText(/Check this category/)).toBeVisible();

		await screen.getByRole("textbox", { name: "Name" }).nth(1).fill("Two");
		await screen.getByRole("textbox", { name: "Key" }).nth(1).fill("two");
		await screen
			.getByRole("checkbox", { name: "Limit the abstentions" })
			.nth(1)
			.click();
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});
		const second = screen.getByRole("group", { name: "Category 2" });
		const field = (name: string) =>
			second.getByRole("textbox", { name, exact: true });
		await field("Yes votes needed: numerator").fill("2");
		await field("Denominator").fill("3");
		await field("At most: numerator").fill("1");
		await field("Limit denominator").fill("4");
		await field("Quorum").fill("3");
		for (const [name, value] of [
			["Of", "present"],
			["Abstentions", "against"],
			["Limit of", "members"],
		] as const) {
			await second
				.getByRole("combobox", { name, exact: true })
				.selectOptions(value);
		}
		for (const name of [
			"The fraction must be exceeded, not only reached",
			"Must stay below the limit",
			"Write the outcome into the protocol automatically",
			"Allow the majority placeholder M",
		]) {
			await second.getByRole("checkbox", { name }).click();
		}
		await screen.getByRole("button", { name: "Save categories" }).click();
		await expect.element(screen.getByText("Saved.")).toBeVisible();
		expect(call.mock.lastCall![2]).toMatchObject({
			categories: [{ key: "simple" }, { key: "two", label: "Two" }],
		});
	});

	it("asks before removing one, and keeps the list when it is in use", async () => {
		const { screen } = await mount(MotionCategories, {
			categories: () => stored,
			saveCategories: () => ({
				inUse: [{ key: "simple", types: ["Board"] }],
			}),
		});
		const remove = screen.getByRole("button", { name: "Remove category 1" });
		await remove.click();
		await screen.getByRole("button", { name: "Cancel" }).click();
		await remove.click();
		await expect
			.element(
				screen.getByRole("dialog", {
					name: "Remove the category Simple majority?",
				}),
			)
			.toBeVisible();
		await screen.getByRole("button", { name: "Remove category" }).click();
		expect(screen.getByRole("textbox", { name: "Name" }).query()).toBeNull();
		await screen.getByRole("button", { name: "Save categories" }).click();
		await expect
			.element(
				screen.getByText(
					"simple cannot be removed: it is the default of Board.",
				),
			)
			.toBeVisible();
		await expect
			.element(screen.getByRole("textbox", { name: "Name" }))
			.toHaveValue("Simple majority");
	});

	it("names a category without a name by its number when removing it", async () => {
		const { screen } = await mount(MotionCategories, {
			categories: () => ({ categories: [] }),
		});
		await screen.getByRole("button", { name: "Add category" }).click();
		await screen.getByRole("button", { name: "Remove category 1" }).click();
		await expect
			.element(screen.getByRole("dialog", { name: "Remove the category 1?" }))
			.toBeVisible();
	});

	it("says when it cannot load or save", async () => {
		const unloaded = await mount(MotionCategories, { categories: fail });
		await expect
			.element(unloaded.screen.getByText("This could not be loaded."))
			.toBeVisible();
		await unloaded.screen.unmount();
		const { screen } = await mount(MotionCategories, {
			categories: () => stored,
			saveCategories: fail,
		});
		await screen.getByRole("button", { name: "Save categories" }).click();
		await expect.element(screen.getByText("Saving failed.")).toBeVisible();
	});
});
