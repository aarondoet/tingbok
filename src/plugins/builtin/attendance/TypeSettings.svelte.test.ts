import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../app.css";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import {
	type Answers,
	mountPluginComponent,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import peopleClient from "../people/client.ts";
import client from "./client.ts";
import TypeSettings from "./TypeSettings.svelte";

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

const fail = () => {
	throw new Error("no");
};

const stored = {
	expectedGroup: "G-1",
	maxProxies: "2",
	quorumMin: "3",
	quorumNum: "1",
	quorumDen: "2",
	quorumStrict: true,
	quorumWeighted: false,
};
const empty = {
	expectedGroup: "",
	maxProxies: "",
	quorumMin: "",
	quorumNum: "",
	quorumDen: "",
	quorumStrict: false,
	quorumWeighted: false,
};
const groups = () => [
	{ groupId: "G-1", handle: "board", displayName: "Board members" },
	{ groupId: "G-2", handle: "club", displayName: "Club members" },
];

/** Mounts the section in a form that keeps the registered save. */
async function mount(answers: Answers = {}, people = true) {
	const unregister = vi.fn();
	const registerSave = vi.fn<TypeFormSectionProps["registerSave"]>(
		() => unregister,
	);
	const mounted = await mountPluginComponent({
		pluginId: "builtin:attendance",
		entry: client,
		target: TypeSettings,
		props: { typeId: "board", registerSave },
		answers: {
			typeSettings: () => stored,
			listGroups: groups,
			saveTypeSettings: () => ({}),
			...answers,
		},
		enabled: people
			? [{ pluginId: "builtin:people", entry: peopleClient }]
			: [],
	});
	const save = async () => {
		await vi.waitFor(() => expect(registerSave).toHaveBeenCalledTimes(1));
		return registerSave.mock.calls[0]![0]();
	};
	const saved = () =>
		mounted.call.mock.calls
			.filter(([, action]) => action === "saveTypeSettings")
			.map(([, , input]) => input);
	return { ...mounted, save, saved, registerSave, unregister };
}

describe("the attendance settings of a type", () => {
	it("shows what is stored, accessible with mouse and touch, and saves it unchanged", async () => {
		const { screen, save, saved } = await mount();
		await expect
			.element(screen.getByRole("combobox", { name: "Expected members" }))
			.toHaveValue("Board members");
		await expect
			.element(screen.getByRole("textbox", { name: "Proxies per attendee" }))
			.toHaveValue("2");
		await expect
			.element(screen.getByRole("checkbox", { name: /More than the share/ }))
			.toBeChecked();
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});
		expect(await save()).toBe(true);
		expect(saved()).toEqual([{ typeId: "board", ...stored }]);
		await expect
			.element(screen.getByText("The attendance settings were saved."))
			.toBeVisible();
	});

	it("takes a group, the proxies and a quorum, and says that a share needs the group", async () => {
		const { screen, save, saved } = await mount({ typeSettings: () => empty });
		const field = (name: string | RegExp) =>
			screen.getByRole("textbox", { name });
		const weighted = screen.getByRole("checkbox", {
			name: /Share by vote weight/,
		});
		const note = screen.getByText(/The share needs the expected members/);
		await field("Proxies per attendee").fill("1");
		await field("Least number of members present").fill("4");
		expect(weighted.query()).toBeNull();
		await field(/denominator/).fill("3");
		await field(/numerator/).fill("2");
		await expect.element(note).toBeVisible();
		await weighted.click();
		await screen.getByRole("checkbox", { name: /More than the share/ }).click();

		await screen
			.getByRole("combobox", { name: "Expected members" })
			.fill("club");
		await screen.getByRole("option", { name: "Club members" }).click();
		await expect.element(note).not.toBeInTheDocument();
		await save();
		expect(saved()).toEqual([
			{
				typeId: "board",
				expectedGroup: "G-2",
				maxProxies: "1",
				quorumMin: "4",
				quorumNum: "2",
				quorumDen: "3",
				quorumStrict: true,
				quorumWeighted: true,
			},
		]);
	});

	it("saves a type without a group", async () => {
		const { save, saved } = await mount({ typeSettings: () => empty });
		expect(await save()).toBe(true);
		expect(saved()).toEqual([{ typeId: "board", ...empty }]);
	});

	it.each([
		["max-proxies", "Proxies per attendee", /from 0 to 100/],
		["quorum-min", "Least number of members present", /Enter a whole number/],
		["quorum-share", "Share of all members: numerator", /both numbers/],
	])(
		"marks the field of the problem %s, and says that nothing was saved",
		async (problem, name, text) => {
			const { screen, save } = await mount({
				saveTypeSettings: () => ({ problem }),
			});
			expect(await save()).toBe(false);
			await expect
				.element(screen.getByRole("textbox", { name }))
				.toHaveAccessibleDescription(text);
			await expect
				.element(screen.getByText(/The attendance settings were not saved/))
				.toBeVisible();
		},
	);

	it("keeps a group whose name cannot be read", async () => {
		for (const listGroups of [fail, () => []]) {
			const { screen, save, saved } = await mount({ listGroups });
			await expect
				.element(screen.getByRole("combobox", { name: "Expected members" }))
				.toHaveValue("A people group is chosen");
			await save();
			expect(saved()).toEqual([{ typeId: "board", ...stored }]);
			await screen.unmount();
		}
	});

	it("shows no group field without the people plugin's picker, and keeps the group", async () => {
		const { screen, save, saved } = await mount({}, false);
		await expect
			.element(screen.getByRole("textbox", { name: "Proxies per attendee" }))
			.toBeVisible();
		expect(screen.getByRole("combobox").query()).toBeNull();
		await save();
		expect(saved()).toEqual([{ typeId: "board", ...stored }]);
	});

	it("says when saving failed", async () => {
		const { screen, save } = await mount({ saveTypeSettings: fail });
		expect(await save()).toBe(false);
		await expect
			.element(screen.getByText("The attendance settings could not be saved."))
			.toBeVisible();
	});

	it("registers no save when the settings could not be loaded", async () => {
		const { screen, registerSave } = await mount({ typeSettings: fail });
		await expect
			.element(screen.getByText("The attendance settings could not be loaded."))
			.toBeVisible();
		expect(registerSave).not.toHaveBeenCalled();
	});

	it("says that it loads, and takes its save back when it leaves the form", async () => {
		let answer: (value: unknown) => void = () => {};
		const { screen, registerSave, unregister } = await mount({
			typeSettings: () => new Promise((resolve) => (answer = resolve)),
		});
		await expect
			.element(screen.getByText("Loading the attendance settings…"))
			.toBeVisible();
		expect(registerSave).not.toHaveBeenCalled();
		answer(stored);
		await vi.waitFor(() => expect(registerSave).toHaveBeenCalledTimes(1));
		await screen.unmount();
		expect(unregister).toHaveBeenCalledTimes(1);
	});
});
