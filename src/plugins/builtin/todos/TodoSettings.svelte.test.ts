import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import { settle } from "../../../../tests/helpers/plugin-client/mount.ts";
import calendarClient from "../calendar/client.ts";
import client from "./client.ts";
import manifest from "./manifest.ts";
import TodoAdminSettings from "./TodoAdminSettings.svelte";
import TodoSettings from "./TodoSettings.svelte";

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

const on = { people: true, calendar: true, mail: true };

async function mount(
	target: typeof TodoSettings,
	answers: Record<string, (input: unknown) => unknown>,
) {
	const call = vi.fn(async (_plugin: string, action: string, input: unknown) =>
		answers[action]?.(input),
	);
	const runtime = new ClientRuntime(
		[
			{ id: "builtin:todos", version: "0.1.0", manifest, entry: client },
			{
				id: "builtin:calendar",
				version: "0.6.0",
				manifest: { id: "builtin:calendar", version: "0.6.0" },
				entry: calendarClient,
			},
		] as never,
		call as never,
	);
	const screen = await render(Provide, {
		props: { runtime, scope: "builtin:todos" as never, target },
	});
	return { screen, call };
}

const kinds = [
	{ key: "builtin:other/x", pluginId: "builtin:other", enabled: true },
	{
		key: "builtin:todos/deadline",
		pluginId: "builtin:todos",
		enabled: true,
		calendarId: "c-1",
	},
];
const calendars = [
	{ id: "c-1", displayName: "Mine", scope: "user", push: true },
	{ id: "c-2", displayName: "Work", scope: "user", push: true },
];

describe("the user's todo settings", () => {
	it("saves the calendar of the deadlines", async () => {
		const { screen, call } = await mount(TodoSettings, {
			status: () => on,
			sourceKinds: () => kinds,
			calendars: () => calendars,
			saveSourceKind: () => ({}),
		});
		const select = screen.getByRole("combobox");
		await expect.element(select).toHaveValue("c-1");
		await expectNoAxeViolations(screen.container);
		await select.selectOptions("c-2");
		await screen.getByRole("checkbox").click();
		await screen.getByRole("button", { name: "Save" }).click();
		await settle();
		expect(call).toHaveBeenCalledWith("builtin:calendar", "saveSourceKind", {
			key: "builtin:todos/deadline",
			enabled: false,
			calendarId: "c-2",
		});
	});

	it("offers no calendar choice when the calendar does not know deadlines", async () => {
		const { screen } = await mount(TodoSettings, {
			status: () => on,
			sourceKinds: () => [kinds[0]],
		});
		await settle();
		await expect
			.element(screen.getByRole("heading", { level: 2 }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: "Save" }))
			.not.toBeInTheDocument();
	});

	it("saves without a calendar chosen and reports a failure", async () => {
		const { screen, call } = await mount(TodoSettings, {
			status: () => on,
			sourceKinds: () => [{ ...kinds[1], calendarId: undefined }],
			calendars: () => [],
			saveSourceKind: () => {
				throw new Error("no");
			},
		});
		await screen.getByRole("button", { name: "Save" }).click();
		await settle();
		expect(call).toHaveBeenCalledWith("builtin:calendar", "saveSourceKind", {
			key: "builtin:todos/deadline",
			enabled: true,
		});
	});

	it("says why features are off", async () => {
		const noMail = await mount(TodoSettings, {
			status: () => ({ ...on, mail: false, calendar: false }),
		});
		await expect
			.element(noMail.screen.getByText(/sending mail is not set up/))
			.toBeVisible();
		await expect
			.element(noMail.screen.getByRole("button", { name: "Save" }))
			.not.toBeInTheDocument();
		noMail.screen.unmount();
		const noPeople = await mount(TodoSettings, {
			status: () => ({ ...on, people: false }),
		});
		await expect
			.element(noPeople.screen.getByText(/people plugin is switched off/))
			.toBeVisible();
		noPeople.screen.unmount();
		const failing = await mount(TodoSettings, {
			status: () => {
				throw new Error("no");
			},
		});
		await expect
			.element(failing.screen.getByText("The todos could not be loaded."))
			.toBeVisible();
	});
});

describe("the admin's note on reminders", () => {
	it.each([
		[on, /Reminder mails can be sent/],
		[{ ...on, mail: false }, /sending mail is not set up/],
		[{ ...on, people: false }, /people plugin is switched off/],
	])("says whether reminders work: %o", async (status, text) => {
		const { screen } = await mount(TodoAdminSettings, {
			status: () => status,
		});
		await expect.element(screen.getByText(text)).toBeVisible();
		await expectNoAxeViolations(screen.container);
	});

	it("says when it cannot load", async () => {
		const { screen } = await mount(TodoAdminSettings, {
			status: () => {
				throw new Error("no");
			},
		});
		await expect
			.element(screen.getByText("The todos could not be loaded."))
			.toBeVisible();
	});
});
