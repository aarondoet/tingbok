import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
	const { default: messages } = await import("./messages/en.json");
	return englishSamples(messages);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

const SHARED = [
	{
		id: "shared-1",
		label: "Office",
		serverUrl: "https://office.example.org/",
		username: "office",
		calendars: [{ id: "office", displayName: "Office", push: true }],
	},
];
const CALENDARS = [
	{
		id: "office",
		displayName: "Office",
		scope: "shared",
		push: true,
		isDefault: false,
	},
];

function answers(overrides: Record<string, (input: unknown) => unknown> = {}) {
	return {
		settings: () => ({ removeMode: "delete", sharedCalendarId: "office" }),
		sharedAccounts: () => SHARED,
		calendars: () => CALENDARS,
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

describe("AdminCalendars", () => {
	it("shows the settings, the shared accounts and the calendars that receive events", async () => {
		const { screen } = await mount();
		await expect
			.element(
				screen.getByRole("combobox", { name: "When an event is removed" }),
			)
			.toHaveValue("delete");
		await expect
			.element(screen.getByRole("combobox", { name: "Shared calendar" }))
			.toHaveValue("office");
		await expect
			.element(
				screen.getByRole("checkbox", { name: "Office: Send events here" }),
			)
			.toBeChecked();
		await expectNoAxeViolations(screen.container);
	});

	it("saves the remove mode and the shared calendar", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen
			.getByRole("combobox", { name: "When an event is removed" })
			.selectOptions("cancel");
		await screen.getByRole("button", { name: "Save settings" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "saveSettings", {
				removeMode: "cancel",
				sharedCalendarId: "office",
			}),
		);
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("The calendar settings were saved.");
	});

	it("saves the settings without a shared calendar when none is chosen", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen
			.getByRole("combobox", { name: "Shared calendar" })
			.selectOptions("");
		await screen.getByRole("button", { name: "Save settings" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "saveSettings", {
				removeMode: "delete",
			}),
		);
	});

	it("sends a shared calendar's flag when it is changed", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen
			.getByRole("checkbox", { name: "Office: Send events here" })
			.click();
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
					serverUrl: "https://books.example.org/",
					username: "books",
					password: "pw",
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

	it("says there is no shared account and no shared calendar yet", async () => {
		const { screen } = await mount({
			settings: () => ({ removeMode: "cancel" }),
			sharedAccounts: () => [],
			calendars: () => [],
		});
		await expect
			.element(screen.getByText("There are no shared accounts yet."))
			.toBeInTheDocument();
		await expect
			.element(
				screen.getByText("No shared calendar. Add a shared account first."),
			)
			.toBeInTheDocument();
	});

	it("names the reason when the server refuses a change", async () => {
		const { screen } = await mount({
			saveSettings: () => {
				throw new Error("calendar-not-found");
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
				throw new Error("sign-in-required");
			},
		});
		await expect
			.element(screen.getByText("The calendars could not be loaded."))
			.toBeInTheDocument();
	});

	it("keeps the shared account form as typed when the server refuses it", async () => {
		const { screen } = await mount({
			saveSharedAccount: () => {
				throw new Error("account-unreachable");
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
					serverUrl: "https://books.example.org/",
					username: "books",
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

	it("lists only the shared calendars that receive events as the shared calendar choices", async () => {
		const { screen } = await mount({
			calendars: () => [
				...CALENDARS,
				{
					id: "family",
					displayName: "Family",
					scope: "user",
					push: true,
					isDefault: true,
				},
				{
					id: "quiet",
					displayName: "Quiet",
					scope: "shared",
					push: false,
					isDefault: false,
				},
			],
			sharedAccounts: () => [
				{
					...SHARED[0]!,
					calendars: [
						{ id: "office", displayName: "Office", push: true },
						{ id: "quiet", displayName: "Quiet", push: false },
					],
				},
			],
		});
		await settle();
		await expect
			.element(screen.getByRole("option", { name: "Office" }))
			.toBeInTheDocument();
		expect(screen.getByRole("option", { name: "Quiet" }).query()).toBeNull();
		await expect
			.element(
				screen.getByRole("checkbox", { name: "Quiet: Send events here" }),
			)
			.not.toBeChecked();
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
