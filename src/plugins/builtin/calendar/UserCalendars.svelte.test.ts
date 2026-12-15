import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import client from "./client.ts";
import UserCalendars from "./UserCalendars.svelte";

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

const ACCOUNTS = [
	{
		id: "acc-1",
		label: "Home",
		serverUrl: "https://cal.example.org/",
		username: "ana",
		calendars: [
			{
				id: "work",
				displayName: "Work",
				href: "/work/",
				pull: true,
				push: true,
				isDefault: true,
			},
			{
				id: "family",
				displayName: "Family",
				href: "/family/",
				pull: false,
				push: true,
				isDefault: false,
			},
		],
	},
];
const KINDS = [
	{ key: "example:meetings/meeting", label: "Meeting", enabled: true },
];
const CALENDARS = [
	{
		id: "work",
		displayName: "Work",
		scope: "user",
		push: true,
		isDefault: true,
	},
	{
		id: "family",
		displayName: "Family",
		scope: "user",
		push: true,
		isDefault: false,
	},
];

/** The answers of a user with one account and one event kind; `overrides` replace one action's answer. */
function answers(overrides: Record<string, (input: unknown) => unknown> = {}) {
	return {
		accounts: () => ACCOUNTS,
		sourceKinds: () => KINDS,
		calendars: () => CALENDARS,
		testAccount: () => ({
			calendars: [
				{ href: "/work/", displayName: "Work" },
				{ href: "/family/", displayName: "Family" },
			],
		}),
		saveAccount: () => ACCOUNTS[0],
		deleteAccount: () => ({}),
		setCalendar: () => ({}),
		saveSourceKind: () => ({}),
		...overrides,
	};
}

function mount(overrides: Record<string, (input: unknown) => unknown> = {}) {
	return mountPluginComponent({
		pluginId: "builtin:calendar",
		entry: client,
		target: UserCalendars,
		answers: answers(overrides),
	});
}

describe("UserCalendars", () => {
	it("lists the accounts, their calendars and the event kinds the user may receive", async () => {
		const { screen } = await mount();
		await expect.element(screen.getByText("Home")).toBeInTheDocument();
		await expect
			.element(screen.getByText("Default", { exact: true }))
			.toBeInTheDocument();
		await expect
			.element(screen.getByRole("checkbox", { name: "Receive Meeting" }))
			.toBeChecked();
		await expect
			.element(screen.getByRole("button", { name: "Make default" }))
			.toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("tests an account with the form's values and reports the calendars it found", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen.getByRole("textbox", { name: "Name" }).fill("Office");
		await screen
			.getByRole("textbox", { name: "Server address" })
			.fill("https://office.example.org/");
		await screen.getByRole("textbox", { name: "User name" }).fill("office");
		await screen.getByRole("button", { name: "Test connection" }).click();
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("Connected. Found 2 calendars.");
		expect(call).toHaveBeenCalledWith("builtin:calendar", "testAccount", {
			serverUrl: "https://office.example.org/",
			username: "office",
			password: "",
		});
	});

	it("edits an account and keeps the stored password when none is typed", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen.getByRole("button", { name: "Edit account Home" }).click();
		await screen.getByRole("button", { name: "Save account" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "saveAccount", {
				id: "acc-1",
				label: "Home",
				serverUrl: "https://cal.example.org/",
				username: "ana",
			}),
		);
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("The account was saved.");
	});

	it("adds an account with a password", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen.getByRole("textbox", { name: "Name" }).fill("Work");
		await screen
			.getByRole("textbox", { name: "Server address" })
			.fill("https://work.example.org/");
		await screen.getByRole("textbox", { name: "User name" }).fill("ana");
		await screen.getByRole("textbox", { name: "Password" }).fill("secret");
		await screen.getByRole("button", { name: "Save account" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "saveAccount", {
				label: "Work",
				serverUrl: "https://work.example.org/",
				username: "ana",
				password: "secret",
			}),
		);
	});

	it("removes an account after it is confirmed", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen.getByRole("button", { name: "Remove account" }).click();
		const dialog = screen.getByRole("dialog");
		await expect
			.element(dialog.getByText("Remove this account?"))
			.toBeInTheDocument();
		await dialog.getByRole("button", { name: "Remove account" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "deleteAccount", {
				id: "acc-1",
			}),
		);
	});

	it("keeps the account when the removal is cancelled", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen.getByRole("button", { name: "Remove account" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Cancel" })
			.click();
		await expect
			.element(screen.getByRole("button", { name: "Remove account" }))
			.toBeInTheDocument();
		expect(call).not.toHaveBeenCalledWith(
			"builtin:calendar",
			"deleteAccount",
			expect.anything(),
		);
	});

	it("sends a calendar's flags and makes a calendar the default", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen
			.getByRole("checkbox", { name: "Send events here" })
			.nth(1)
			.click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "setCalendar", {
				calendarId: "family",
				push: false,
			}),
		);
		await screen.getByRole("button", { name: "Make default" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "setCalendar", {
				calendarId: "family",
				isDefault: true,
			}),
		);
	});

	it("saves an event kind with the calendar the user chose", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen
			.getByRole("combobox", { name: "Calendar for Meeting" })
			.selectOptions("family");
		await screen.getByRole("button", { name: "Save" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "saveSourceKind", {
				key: "example:meetings/meeting",
				enabled: true,
				calendarId: "family",
			}),
		);
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("Your choice was saved.");
	});

	it("saves an event kind to the default calendar when none is chosen", async () => {
		const { screen, call } = await mount({
			sourceKinds: () => [
				{
					key: "example:meetings/meeting",
					label: "Meeting",
					enabled: false,
					calendarId: "",
				},
			],
		});
		await settle();
		await screen.getByRole("button", { name: "Save" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "saveSourceKind", {
				key: "example:meetings/meeting",
				enabled: false,
			}),
		);
	});

	it("says so when the user has no account and no event kind", async () => {
		const { screen } = await mount({
			accounts: () => [],
			sourceKinds: () => [],
		});
		await expect
			.element(screen.getByText("You have no calendar accounts yet."))
			.toBeInTheDocument();
		await expect
			.element(screen.getByText("No events are sent yet."))
			.toBeInTheDocument();
	});

	it("names the reason when the server refuses a change", async () => {
		const { screen } = await mount({
			saveAccount: () => {
				throw new Error("account-unreachable");
			},
		});
		await settle();
		await screen.getByRole("button", { name: "Save account" }).click();
		await expect
			.element(
				screen.getByText(
					"The server could not be reached or the login failed.",
				),
			)
			.toBeInTheDocument();
	});

	it("says the settings could not be loaded when the server refuses", async () => {
		const { screen } = await mount({
			accounts: () => {
				throw new Error("sign-in-required");
			},
		});
		await expect
			.element(screen.getByText("The calendars could not be loaded."))
			.toBeInTheDocument();
	});

	it("names the reason when a connection test fails", async () => {
		const { screen } = await mount({
			testAccount: () => {
				throw new Error("account-unreachable");
			},
		});
		await settle();
		await screen.getByRole("textbox", { name: "Name" }).fill("Office");
		await screen
			.getByRole("textbox", { name: "Server address" })
			.fill("https://office.example.org/");
		await screen.getByRole("textbox", { name: "User name" }).fill("office");
		await screen.getByRole("button", { name: "Test connection" }).click();
		await expect
			.element(
				screen.getByText(
					"The server could not be reached or the login failed.",
				),
			)
			.toBeInTheDocument();
	});

	it("keeps the form of the account being edited when another is removed", async () => {
		const { screen, call } = await mount({
			accounts: () => [
				...ACCOUNTS,
				{ ...ACCOUNTS[0]!, id: "acc-2", label: "Office", calendars: [] },
			],
		});
		await settle();
		await screen.getByRole("button", { name: "Edit account Home" }).click();
		await screen.getByRole("button", { name: "Remove account" }).nth(1).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Remove account" })
			.click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "deleteAccount", {
				id: "acc-2",
			}),
		);
		await expect
			.element(screen.getByRole("textbox", { name: "Name" }))
			.toHaveValue("Home");
	});

	it("offers neither the default mark nor the make-default button for a calendar that receives nothing", async () => {
		const { screen } = await mount({
			accounts: () => [
				{
					...ACCOUNTS[0]!,
					calendars: [
						{
							id: "quiet",
							displayName: "Quiet",
							href: "/quiet/",
							pull: true,
							push: false,
							isDefault: false,
						},
					],
				},
			],
		});
		await settle();
		await expect.element(screen.getByText("Quiet")).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: "Make default" }).query(),
		).toBeNull();
	});

	it("clears the form when the account being edited is removed", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen.getByRole("button", { name: "Edit account Home" }).click();
		await screen.getByRole("button", { name: "Remove account" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Remove account" })
			.click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "deleteAccount", {
				id: "acc-1",
			}),
		);
		await expect
			.element(screen.getByRole("heading", { name: "Add an account" }))
			.toBeInTheDocument();
	});

	it("tests an edited account with its stored password", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen.getByRole("button", { name: "Edit account Home" }).click();
		await screen.getByRole("button", { name: "Test connection" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith(
				"builtin:calendar",
				"testAccount",
				expect.objectContaining({ accountId: "acc-1", password: "" }),
			),
		);
	});

	it("turns an event kind off and saves it", async () => {
		const { screen, call } = await mount();
		await settle();
		await screen.getByRole("checkbox", { name: "Receive Meeting" }).click();
		await screen.getByRole("button", { name: "Save" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "saveSourceKind", {
				key: "example:meetings/meeting",
				enabled: false,
			}),
		);
	});
});
