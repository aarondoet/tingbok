import { refusal } from "../../../../tests/helpers/plugin-client/refusal.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { m } from "./i18n.gen.js";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import AdminCalendars from "./AdminCalendars.svelte";
import client from "./client.ts";

vi.mock("./i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: messages } = await import("./messages/english.ts");
	return englishSamples(messages);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

/** The CalDAV service as the server describes it to the form. */
const SERVICES = [
	{
		key: "builtin:calendar/caldav",
		label: "CalDAV",
		signIn: false,
		fields: [
			{
				id: "serverUrl",
				label: "Server address",
				type: "url",
				required: true,
			},
			{ id: "username", label: "User name", type: "text", required: true },
			{ id: "password", label: "Password", type: "secret", required: true },
		],
	},
];
const calendarNamed = (id: string, displayName: string, push = true) => ({
	id,
	displayName,
	href: `/${id}/`,
	pull: false,
	push,
	isDefault: false,
});
const SHARED = [
	{
		id: "shared-1",
		label: "Office",
		scope: "shared",
		provider: "builtin:calendar/caldav",
		available: true,
		values: [
			{ id: "serverUrl", value: "https://office.example.org/" },
			{ id: "username", value: "office" },
		],
		calendars: [calendarNamed("office", "Office")],
	},
];
function answers(overrides: Record<string, (input: unknown) => unknown> = {}) {
	return {
		settings: () => ({ removeMode: "delete" }),
		sharedAccounts: () => SHARED,
		services: () => SERVICES,
		saveSettings: () => ({}),
		saveSharedAccount: () => SHARED[0],
		deleteSharedAccount: () => ({}),
		setCalendar: () => ({}),
		...overrides,
	};
}

function mount(overrides: Record<string, (input: unknown) => unknown> = {}) {
	return mountPluginComponent({
		pluginId: "builtin:calendar",
		entry: client,
		target: AdminCalendars,
		answers: answers(overrides),
	});
}

/** The switch of a calendar that says whether it receives events. */
const sendSwitch = (
	screen: Awaited<ReturnType<typeof mount>>["screen"],
	name: string,
) =>
	screen
		.getByRole("group", { name: `Calendar ${name}` })
		.getByRole("checkbox", { name: "Send events here" });

describe("AdminCalendars", () => {
	it("shows the settings, the shared accounts and the calendars that receive events", async () => {
		const { screen } = await mount();
		await expect
			.element(
				screen.getByRole("combobox", { name: "When an event is removed" }),
			)
			.toHaveValue("delete");
		await expect.element(sendSwitch(screen, "Office")).toBeChecked();
		await expectNoAxeViolations(screen.container);
	});

	it("saves the remove mode", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen
			.getByRole("combobox", { name: "When an event is removed" })
			.selectOptions("cancel");
		await screen.getByRole("button", { name: "Save settings" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "saveSettings", {
				removeMode: "cancel",
			}),
		);
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("The calendar settings were saved.");
	});

	it("sends a shared calendar's flag when it is changed", async () => {
		const { screen, call } = await mount();
		await settle();
		await sendSwitch(screen, "Office").click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "setCalendar", {
				calendarId: "office",
				push: false,
			}),
		);
	});

	it("adds a shared account, and edits and removes one", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen.getByRole("textbox", { name: "Name" }).fill("Books");
		await screen
			.getByRole("textbox", { name: "Server address" })
			.fill("https://books.example.org/");
		await screen.getByRole("textbox", { name: "User name" }).fill("books");
		await screen.getByRole("textbox", { name: "Password" }).fill("pw");
		await screen.getByRole("button", { name: "Save account" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith(
				"builtin:calendar",
				"saveSharedAccount",
				{
					label: "Books",
					provider: "builtin:calendar/caldav",
					fields: {
						serverUrl: "https://books.example.org/",
						username: "books",
						password: "pw",
					},
				},
			),
		);
		await screen.getByRole("button", { name: "Edit account Office" }).click();
		await screen.getByRole("button", { name: "Remove account" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Remove account" })
			.click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith(
				"builtin:calendar",
				"deleteSharedAccount",
				{ id: "shared-1" },
			),
		);
	});

	it("says there is no shared account yet", async () => {
		const { screen } = await mount({
			settings: () => ({ removeMode: "cancel" }),
			sharedAccounts: () => [],
		});
		await expect
			.element(screen.getByText("There are no shared accounts yet."))
			.toBeInTheDocument();
	});

	it("names the reason when the server refuses a change", async () => {
		const { screen } = await mount({
			saveSettings: () => {
				throw refusal(m.error_calendar_not_found());
			},
		});
		await settle();
		await screen.getByRole("button", { name: "Save settings" }).click();
		await expect
			.element(screen.getByText("That calendar is not available to you."))
			.toBeInTheDocument();
	});

	it("says the settings could not be loaded when the server refuses", async () => {
		const { screen } = await mount({
			settings: () => {
				throw refusal(m.error_sign_in_required());
			},
		});
		await expect
			.element(screen.getByText("The calendars could not be loaded."))
			.toBeInTheDocument();
	});

	it("keeps the shared account form as typed when the server refuses it", async () => {
		const { screen } = await mount({
			saveSharedAccount: () => {
				throw refusal(m.error_account_unreachable());
			},
		});
		await settle();
		await screen.getByRole("textbox", { name: "Name" }).fill("Books");
		await screen
			.getByRole("textbox", { name: "Server address" })
			.fill("https://books.example.org/");
		await screen.getByRole("textbox", { name: "User name" }).fill("books");
		await screen.getByRole("button", { name: "Save account" }).click();
		await expect
			.element(screen.getByRole("textbox", { name: "Name" }))
			.toHaveValue("Books");
		await expect
			.element(
				screen.getByText(
					"The server could not be reached or the login failed.",
				),
			)
			.toBeInTheDocument();
	});

	it("keeps the form when a different shared account is removed", async () => {
		const { screen } = await mount({
			sharedAccounts: () => [
				...SHARED,
				{
					id: "shared-2",
					label: "Books",
					scope: "shared",
					provider: "builtin:calendar/caldav",
					available: true,
					values: [
						{ id: "serverUrl", value: "https://books.example.org/" },
						{ id: "username", value: "books" },
					],
					calendars: [],
				},
			],
		});
		await settle();
		await screen.getByRole("button", { name: "Edit account Office" }).click();
		await screen.getByRole("button", { name: "Remove account" }).nth(1).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Remove account" })
			.click();
		await expect
			.element(screen.getByRole("textbox", { name: "Name" }))
			.toHaveValue("Office");
	});

	it("keeps a shared account when its removal is cancelled", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen.getByRole("button", { name: "Remove account" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Cancel" })
			.click();
		await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
		await expect
			.element(screen.getByRole("button", { name: "Remove account" }))
			.toBeInTheDocument();
		expect(call).not.toHaveBeenCalledWith(
			"builtin:calendar",
			"deleteSharedAccount",
			expect.anything(),
		);
	});

	it("shows a shared calendar that does not receive events with its switch off", async () => {
		const { screen } = await mount({
			sharedAccounts: () => [
				{
					...SHARED[0]!,
					calendars: [
						calendarNamed("office", "Office"),
						calendarNamed("quiet", "Quiet", false),
					],
				},
			],
		});
		await settle();
		await expect.element(sendSwitch(screen, "Quiet")).not.toBeChecked();
	});

	it("saves an edited shared account under its id", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen.getByRole("button", { name: "Edit account Office" }).click();
		await screen.getByRole("button", { name: "Save account" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith(
				"builtin:calendar",
				"saveSharedAccount",
				expect.objectContaining({ id: "shared-1", label: "Office" }),
			),
		);
	});
});
