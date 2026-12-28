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

const calendar = {
	pushToCalendars: true,
	calendarAudience: "groups",
	calendarGroups: ["board"],
	inviteExpected: true,
	knownGroups: ["board", "staff"],
};
const stored = {
	defaultUrl: "https://meet.example.org/board",
	createAtCompile: false,
	calendar,
};

/** Mounts the section in a form that keeps the registered save. */
async function mount(answers: Answers = {}) {
	const unregister = vi.fn();
	const registerSave = vi.fn<TypeFormSectionProps["registerSave"]>(
		() => unregister,
	);
	const mounted = await mountPluginComponent({
		pluginId: "builtin:meetings",
		entry: client,
		target: TypeSettings,
		props: { typeId: "board", registerSave },
		answers: {
			typeSettings: () => stored,
			saveTypeSettings: () => ({ invalidUrl: false }),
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

describe("the meeting settings of a type", () => {
	it("shows what is stored, accessible with mouse and touch, without a button of its own", async () => {
		const { screen, saved, save } = await mount();
		const url = screen.getByRole("textbox", {
			name: "Default online meeting URL",
		});
		await expect.element(url).toHaveValue(stored.defaultUrl);
		await expect
			.element(
				screen.getByRole("checkbox", { name: "Push meetings to calendars" }),
			)
			.toBeChecked();
		await expect
			.element(screen.getByRole("combobox", { name: "Calendar audience" }))
			.toHaveValue("groups");
		await expect
			.element(screen.getByRole("button", { name: /board/ }))
			.toBeVisible();
		expect(screen.getByRole("button", { name: /save/i }).query()).toBeNull();
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});
		expect(await save()).toBe(true);
		expect(saved()).toEqual([
			{
				typeId: "board",
				defaultUrl: stored.defaultUrl,
				createAtCompile: false,
				calendar: {
					pushToCalendars: true,
					calendarAudience: "groups",
					calendarGroups: ["board"],
					inviteExpected: true,
				},
			},
		]);
		await expect
			.element(screen.getByText("The meeting settings were saved."))
			.toBeVisible();
	});

	it("saves a changed URL, a group of the type and a typed one, and says what happens without any", async () => {
		const { screen, save, saved } = await mount({
			typeSettings: () => ({
				...stored,
				calendar: {
					...calendar,
					calendarAudience: "readers",
					calendarGroups: [],
				},
			}),
		});
		const audience = screen.getByRole("combobox", {
			name: "Calendar audience",
		});
		await expect.element(audience).toHaveValue("readers");
		const groups = screen.getByRole("combobox", { name: "Calendar groups" });
		expect(groups.query()).toBeNull();
		await audience.selectOptions("groups");
		const none = screen.getByText(/Without a group, only the shared calendar/);
		await expect.element(none).toBeVisible();

		await groups.fill("sta");
		await screen.getByRole("option", { name: "staff" }).click();
		await groups.fill("guests");
		await screen.getByRole("option", { name: /guests/ }).click();
		await expect.element(none).not.toBeInTheDocument();

		await screen
			.getByRole("textbox", { name: "Default online meeting URL" })
			.fill("https://meet.example.org/new");
		await screen
			.getByRole("checkbox", { name: /Plan the next meeting at each compile/ })
			.click();
		await screen
			.getByRole("checkbox", { name: "Invite the expected members by mail" })
			.click();
		expect(await save()).toBe(true);
		expect(saved()).toEqual([
			expect.objectContaining({
				defaultUrl: "https://meet.example.org/new",
				createAtCompile: true,
				calendar: {
					pushToCalendars: true,
					calendarAudience: "groups",
					calendarGroups: ["staff", "guests"],
					inviteExpected: false,
				},
			}),
		]);
	});

	it("hides the audience while pushes are off, and keeps it", async () => {
		const { screen, save, saved } = await mount();
		await screen
			.getByRole("checkbox", { name: "Push meetings to calendars" })
			.click();
		await expect
			.element(screen.getByRole("combobox", { name: "Calendar audience" }))
			.not.toBeInTheDocument();
		await save();
		expect(saved()).toEqual([
			expect.objectContaining({
				calendar: {
					pushToCalendars: false,
					calendarAudience: "groups",
					calendarGroups: ["board"],
					inviteExpected: true,
				},
			}),
		]);
	});

	it("shows and saves no calendar settings without the calendar plugin", async () => {
		const { screen, save, saved } = await mount({
			typeSettings: () => ({ defaultUrl: "", createAtCompile: true }),
		});
		await expect
			.element(screen.getByRole("checkbox", { name: /Plan the next meeting/ }))
			.toBeChecked();
		expect(
			screen
				.getByRole("checkbox", { name: "Push meetings to calendars" })
				.query(),
		).toBeNull();
		await save();
		expect(saved()).toEqual([
			{ typeId: "board", defaultUrl: "", createAtCompile: true },
		]);
	});

	it("marks a URL that is not allowed, and says that nothing was saved", async () => {
		const { screen, save } = await mount({
			saveTypeSettings: () => ({ invalidUrl: true }),
		});
		expect(await save()).toBe(false);
		await expect
			.element(screen.getByText(/The meeting settings were not saved/))
			.toBeVisible();
		await expect
			.element(
				screen.getByRole("textbox", { name: "Default online meeting URL" }),
			)
			.toHaveAccessibleDescription(/Enter an https:\/\/ link/);
	});

	it("says when saving failed", async () => {
		const { screen, save } = await mount({ saveTypeSettings: fail });
		expect(await save()).toBe(false);
		await expect
			.element(screen.getByText("The meeting settings could not be saved."))
			.toBeVisible();
	});

	it("registers no save when the settings could not be loaded", async () => {
		const { screen, registerSave } = await mount({ typeSettings: fail });
		await expect
			.element(screen.getByText("The meeting settings could not be loaded."))
			.toBeVisible();
		expect(registerSave).not.toHaveBeenCalled();
	});

	it("says that it loads, and takes its save back when it leaves the form", async () => {
		let answer: (value: unknown) => void = () => {};
		const { screen, registerSave, unregister } = await mount({
			typeSettings: () => new Promise((resolve) => (answer = resolve)),
		});
		await expect
			.element(screen.getByText("Loading the meeting settings…"))
			.toBeVisible();
		expect(registerSave).not.toHaveBeenCalled();
		answer(stored);
		await vi.waitFor(() => expect(registerSave).toHaveBeenCalledTimes(1));
		await screen.unmount();
		expect(unregister).toHaveBeenCalledTimes(1);
	});
});
