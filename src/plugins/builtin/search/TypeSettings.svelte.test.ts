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

const stored = { language: "german", defaultLanguage: "english" };

/** Mounts the section in a form that keeps the registered save. */
async function mount(answers: Answers = {}) {
	const unregister = vi.fn();
	const registerSave = vi.fn<TypeFormSectionProps["registerSave"]>(
		() => unregister,
	);
	const mounted = await mountPluginComponent({
		pluginId: "builtin:search",
		entry: client,
		target: TypeSettings,
		props: { typeId: "board", registerSave },
		answers: {
			typeSettings: () => stored,
			saveTypeSettings: () => ({ saved: true }),
			...answers,
		},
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

describe("the search settings of a type", () => {
	it("shows the type's language, accessible with mouse and touch, and saves another", async () => {
		const { screen, save, saved } = await mount();
		const language = screen.getByRole("combobox", {
			name: "Text-search language",
		});
		await expect.element(language).toHaveValue("german");
		expect(screen.getByRole("button").query()).toBeNull();
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});
		await language.selectOptions("No stemming");
		expect(await save()).toBe(true);
		expect(saved()).toEqual([{ typeId: "board", language: "simple" }]);
		await expect
			.element(screen.getByText("The search settings were saved."))
			.toBeVisible();
	});

	it("names the instance's language as the default, and goes back to it", async () => {
		const { screen, save, saved } = await mount({
			typeSettings: () => ({ defaultLanguage: "english" }),
		});
		const language = screen.getByRole("combobox", {
			name: "Text-search language",
		});
		await expect
			.element(language)
			.toHaveDisplayValue("Instance default (English)");
		await save();
		expect(saved()).toEqual([{ typeId: "board" }]);
	});

	it("says when saving failed", async () => {
		const { screen, save } = await mount({ saveTypeSettings: fail });
		expect(await save()).toBe(false);
		await expect
			.element(screen.getByText("The search settings could not be saved."))
			.toBeVisible();
	});

	it("registers no save when the settings could not be loaded", async () => {
		const { screen, registerSave } = await mount({ typeSettings: fail });
		await expect
			.element(screen.getByText("The search settings could not be loaded."))
			.toBeVisible();
		expect(registerSave).not.toHaveBeenCalled();
	});

	it("says that it loads, and takes its save back when it leaves the form", async () => {
		let answer: (value: unknown) => void = () => {};
		const { screen, registerSave, unregister } = await mount({
			typeSettings: () => new Promise((resolve) => (answer = resolve)),
		});
		await expect
			.element(screen.getByText("Loading the search settings…"))
			.toBeVisible();
		expect(registerSave).not.toHaveBeenCalled();
		answer(stored);
		await vi.waitFor(() => expect(registerSave).toHaveBeenCalledTimes(1));
		await screen.unmount();
		expect(unregister).toHaveBeenCalledTimes(1);
	});
});
