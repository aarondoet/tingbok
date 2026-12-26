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

const instance = {
	enabled: true,
	offsetsDays: [1, 0],
	afterCreatedDays: [],
	overdueRepeatDays: 7,
};
const own = {
	enabled: false,
	offsetsDays: [7, 1],
	afterCreatedDays: [14],
	overdueRepeatDays: 3,
};
const stored = { own, instance };
const working = { people: true, calendar: true, mail: true };

/** Mounts the section in a form that keeps the registered save. */
async function mount(answers: Answers = {}) {
	const unregister = vi.fn();
	const registerSave = vi.fn<TypeFormSectionProps["registerSave"]>(
		() => unregister,
	);
	const mounted = await mountPluginComponent({
		pluginId: "builtin:todos",
		entry: client,
		target: TypeSettings,
		props: { typeId: "board", registerSave },
		answers: {
			typeSettings: () => stored,
			status: () => working,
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

describe("the todo reminders of a type", () => {
	it("show the type's own values, accessible with mouse and touch, and save them unchanged", async () => {
		const { screen, save, saved } = await mount();
		await expect
			.element(screen.getByRole("combobox", { name: "Send reminders" }))
			.toHaveValue("off");
		await expect
			.element(
				screen.getByRole("textbox", { name: "Own days before the due date" }),
			)
			.toHaveValue("7, 1");
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});
		expect(await save()).toBe(true);
		expect(saved()).toEqual([{ typeId: "board", own }]);
		await expect
			.element(screen.getByText("The todo settings were saved."))
			.toBeVisible();
	});

	it("name the instance's values, and take them over", async () => {
		const { screen, save, saved } = await mount({
			typeSettings: () => ({ own: {}, instance }),
		});
		const shows = (name: string, value: string) =>
			expect
				.element(screen.getByRole("combobox", { name }))
				.toHaveDisplayValue(`Use the instance setting (currently: ${value})`);
		await shows("Send reminders", "On");
		await shows("Days before the due date", "1, 0");
		await shows("Days after a todo was created", "none");
		await shows("Days between reminders of an overdue todo", "7");
		expect(screen.getByRole("textbox").query()).toBeNull();
		await save();
		expect(saved()).toEqual([{ typeId: "board", own: {} }]);
	});

	it("tell an instance without reminders and repeats", async () => {
		const { screen } = await mount({
			typeSettings: () => ({
				own: { enabled: true, overdueRepeatDays: null },
				instance: { ...instance, enabled: false, overdueRepeatDays: null },
			}),
		});
		const repeat = screen.getByRole("combobox", {
			name: "Days between reminders of an overdue todo",
		});
		await expect.element(repeat).toHaveValue("never");
		await expect.element(repeat).toMatchTextContent("currently: Never");
		const enabled = screen.getByRole("combobox", { name: "Send reminders" });
		await expect.element(enabled).toHaveValue("on");
		await expect.element(enabled).toMatchTextContent("currently: Off");
	});

	it("take own days and no repeat", async () => {
		const { screen, save, saved } = await mount({
			typeSettings: () => ({ own: {}, instance }),
		});
		const choose = (name: string, value: string) =>
			screen.getByRole("combobox", { name }).selectOptions(value);
		await choose("Send reminders", "on");
		await choose("Days before the due date", "own");
		await choose("Days after a todo was created", "own");
		await choose("Days between reminders of an overdue todo", "never");
		await screen
			.getByRole("textbox", { name: "Own days before the due date" })
			.fill("14, 3");
		await save();
		expect(saved()).toEqual([
			{
				typeId: "board",
				own: {
					enabled: true,
					offsetsDays: [14, 3],
					afterCreatedDays: [],
					overdueRepeatDays: null,
				},
			},
		]);
	});

	it("are not saved while days are wrong, which are marked", async () => {
		const { screen, save, saved } = await mount();
		const field = (name: string) => screen.getByRole("textbox", { name });
		await field("Own days before the due date").fill("soon");
		await field("Own days after a todo was created").fill("-1");
		await field("Own number of days between reminders").fill("0");
		expect(await save()).toBe(false);
		expect(saved()).toEqual([]);
		await expect
			.element(field("Own days before the due date"))
			.toHaveAccessibleDescription(/at most ten whole numbers/);
		await expect
			.element(field("Own days after a todo was created"))
			.toHaveAccessibleDescription(/at most ten whole numbers/);
		await expect
			.element(field("Own number of days between reminders"))
			.toHaveAccessibleDescription("Enter a whole number from 1 to 3650.");
		await expect
			.element(screen.getByText(/The todo settings were not saved/))
			.toBeVisible();
	});

	it("say when none can be sent, because people or mail are off", async () => {
		const noPeople = await mount({
			status: () => ({ ...working, people: false }),
		});
		await expect
			.element(noPeople.screen.getByText(/the people plugin is switched off/))
			.toBeVisible();
		await noPeople.screen.unmount();
		const noMail = await mount({ status: () => ({ ...working, mail: false }) });
		await expect
			.element(noMail.screen.getByText(/sending mail is not set up/))
			.toBeVisible();
	});

	it("says when saving failed", async () => {
		const { screen, save } = await mount({ saveTypeSettings: fail });
		expect(await save()).toBe(false);
		await expect
			.element(screen.getByText("The todo settings could not be saved."))
			.toBeVisible();
	});

	it("registers no save when the settings could not be loaded", async () => {
		const { screen, registerSave } = await mount({ typeSettings: fail });
		await expect
			.element(screen.getByText("The todo settings could not be loaded."))
			.toBeVisible();
		expect(registerSave).not.toHaveBeenCalled();
	});

	it("says that it loads, and takes its save back when it leaves the form", async () => {
		let answer: (value: unknown) => void = () => {};
		const { screen, registerSave, unregister } = await mount({
			typeSettings: () => new Promise((resolve) => (answer = resolve)),
		});
		await expect
			.element(screen.getByText("Loading the todo settings…"))
			.toBeVisible();
		expect(registerSave).not.toHaveBeenCalled();
		answer(stored);
		await vi.waitFor(() => expect(registerSave).toHaveBeenCalledTimes(1));
		await screen.unmount();
		expect(unregister).toHaveBeenCalledTimes(1);
	});
});
