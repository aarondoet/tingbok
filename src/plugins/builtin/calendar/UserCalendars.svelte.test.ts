import { refusal } from "../../../../tests/helpers/plugin-client/refusal.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { m } from "./i18n.gen.js";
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
const ACCOUNTS = [
	{
		id: "acc-1",
		label: "Home",
		scope: "user",
		provider: "builtin:calendar/caldav",
		available: true,
		values: [
			{ id: "serverUrl", value: "https://cal.example.org/" },
			{ id: "username", value: "ana" },
		],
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

/** The links a new feed link is answered with (the token is shown once). */
const FEED_LINKS = {
	url: "https://tingbok.example.org/api/v1/plugins/builtin/calendar/feed/tok.ics",
	webcalUrl:
		"webcal://tingbok.example.org/api/v1/plugins/builtin/calendar/feed/tok.ics",
};

/** The answers of a user with one account and one event kind; `overrides` replace one action's answer. */
function answers(overrides: Record<string, (input: unknown) => unknown> = {}) {
	return {
		accounts: () => ACCOUNTS,
		services: () => SERVICES,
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
		feedStatus: () => ({ active: false }),
		rotateFeed: () => FEED_LINKS,
		turnOffFeed: () => ({}),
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
			provider: "builtin:calendar/caldav",
			fields: {
				serverUrl: "https://office.example.org/",
				username: "office",
				password: "",
			},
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
				provider: "builtin:calendar/caldav",
				fields: {
					serverUrl: "https://cal.example.org/",
					username: "ana",
					password: "",
				},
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
				provider: "builtin:calendar/caldav",
				fields: {
					serverUrl: "https://work.example.org/",
					username: "ana",
					password: "secret",
				},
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
				throw refusal(m.error_account_unreachable());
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
				throw refusal(m.error_sign_in_required());
			},
		});
		await expect
			.element(screen.getByText("The calendars could not be loaded."))
			.toBeInTheDocument();
	});

	it("names the reason when a connection test fails", async () => {
		const { screen } = await mount({
			testAccount: () => {
				throw refusal(m.error_account_unreachable());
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
				expect.objectContaining({
					id: "acc-1",
					fields: expect.objectContaining({ password: "" }),
				}),
			),
		);
	});

	it("creates a feed link, shows both addresses once and passes axe", async () => {
		const { screen, call } = await mount();
		await settle();
		await expect
			.element(screen.getByText("No feed link yet."))
			.toBeInTheDocument();
		await screen.getByRole("button", { name: "Create feed link" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "rotateFeed", {}),
		);
		await expect
			.element(
				screen.getByRole("textbox", {
					name: /Subscription link \(calendar app\)/,
				}),
			)
			.toHaveValue(FEED_LINKS.webcalUrl);
		await expect
			.element(
				screen.getByRole("textbox", {
					name: /Subscription link \(web address\)/,
				}),
			)
			.toHaveValue(FEED_LINKS.url);
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("The feed link was created.");
		await expectNoAxeViolations(screen.container);
	});

	it("rotates an active feed link only after it is confirmed", async () => {
		const { screen, call } = await mount({
			feedStatus: () => ({ active: true, createdAt: "2026-12-15T10:00:00Z" }),
		});
		await settle();
		await expect
			.element(
				screen.getByText(
					"A feed link is active. It is not shown again for security: rotate it to get a new one.",
				),
			)
			.toBeInTheDocument();
		await screen.getByRole("button", { name: "Rotate link" }).click();
		const dialog = screen.getByRole("dialog");
		await expect
			.element(dialog.getByText("Rotate the feed link?"))
			.toBeInTheDocument();
		await dialog.getByRole("button", { name: "Rotate link" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "rotateFeed", {}),
		);
		await expect
			.element(
				screen.getByText(
					"The feed link was rotated. The old link no longer works.",
				),
			)
			.toBeInTheDocument();
	});

	it("keeps the feed link when rotating is cancelled", async () => {
		const { screen, call } = await mount({
			feedStatus: () => ({ active: true }),
		});
		await settle();
		await screen.getByRole("button", { name: "Rotate link" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Cancel" })
			.click();
		await expect
			.element(screen.getByRole("button", { name: "Turn off feed" }))
			.toBeInTheDocument();
		expect(call).not.toHaveBeenCalledWith("builtin:calendar", "rotateFeed", {});
	});

	it("turns the feed off after it is confirmed", async () => {
		const { screen, call } = await mount({
			feedStatus: () => ({ active: true }),
		});
		await settle();
		await screen.getByRole("button", { name: "Turn off feed" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Turn off feed" })
			.click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "turnOffFeed", {}),
		);
		await expect
			.element(screen.getByText("The calendar feed was turned off."))
			.toBeInTheDocument();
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
