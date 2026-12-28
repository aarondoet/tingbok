import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	expectNoAxeViolations,
	expectNoAxeViolationsInBothThemes,
} from "../../../../tests/helpers/axe.ts";
import {
	mountPluginComponent,
	settle,
} from "../../../../tests/helpers/plugin-client/mount.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import type { AccountView, ServiceView } from "./accounts.ts";
import Accounts from "./Accounts.svelte";
import client from "./client.ts";

vi.mock("./i18n.gen.js", async () => {
	const { englishSamples } =
		await import("../../../../tests/helpers/plugin-client/mount.ts");
	const { default: messages } = await import("./messages/english.ts");
	return englishSamples(messages);
});

const address = location.href;
beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => {
	setContextProvider(() => undefined);
	history.replaceState(null, "", address);
	vi.restoreAllMocks();
});

/** A service with a key of its own, an optional field, and a hint. */
const KEYED: ServiceView = {
	key: "example:club/keyed",
	label: "Club calendar",
	signIn: false,
	fields: [
		{
			id: "club",
			label: "Club",
			hint: "The short name of your club.",
			type: "text",
			required: true,
		},
		{ id: "key", label: "Access key", type: "secret", required: true },
		{ id: "team", label: "Team", type: "text", required: false },
	],
};
/** A service whose accounts are connected at a page of its own. */
const PAGED: ServiceView = {
	key: "example:cloud/paged",
	label: "Cloud calendar",
	signIn: true,
	fields: [],
};

const account = (over: Partial<AccountView> = {}): AccountView => ({
	id: "acc-1",
	scope: "user",
	provider: KEYED.key,
	available: true,
	label: "Rowing",
	values: [{ id: "club", value: "rowing" }],
	calendars: [
		{
			id: "races",
			displayName: "Races",
			href: "races",
			pull: false,
			push: true,
			isDefault: false,
		},
	],
	...over,
});

function mount({
	scope = "user" as "user" | "shared",
	accounts = [account()],
	services = [KEYED, PAGED],
} = {}) {
	const change = vi.fn(async (run: () => Promise<string>) => {
		await run();
		return true;
	});
	return mountPluginComponent({
		pluginId: "builtin:calendar",
		entry: client,
		target: Accounts,
		props: { scope, accounts, services, change },
		answers: {
			testAccount: () => ({ calendars: [] }),
			testSharedAccount: () => ({ calendars: [] }),
			saveAccount: () => accounts[0],
			saveSharedAccount: () => accounts[0],
			signIn: () => ({ url: "https://cloud.example.org/mine" }),
			signInShared: () => ({ url: "https://cloud.example.org/shared" }),
			deleteAccount: () => ({}),
			setCalendar: () => ({}),
		},
	});
}

describe("Accounts", () => {
	it("lists an account with the switches of its calendars and passes axe", async () => {
		const { screen, call } = await mount();
		await settle();
		await expect.element(screen.getByText("rowing")).toBeInTheDocument();
		await screen
			.getByRole("group", { name: "Calendar Races" })
			.getByRole("checkbox", { name: "Show events from this calendar" })
			.click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "setCalendar", {
				calendarId: "races",
				pull: true,
			}),
		);
		await forEachPointer(async () => {
			await expectNoAxeViolationsInBothThemes(screen.container);
		});
	});

	it("asks for the fields of the chosen service, with hints and optional ones marked", async () => {
		const { screen, call } = await mount({ accounts: [] });
		await settle();
		await expect
			.element(screen.getByText("The short name of your club."))
			.toBeInTheDocument();
		await expect
			.element(screen.getByLabelText("Access key"))
			.toHaveAttribute("type", "password");
		await screen.getByRole("textbox", { name: "Name" }).fill("Sailing");
		await screen.getByRole("textbox", { name: "Club" }).fill("sailing");
		await screen.getByRole("textbox", { name: "Access key" }).fill("k-1");
		await expect
			.element(screen.getByRole("textbox", { name: "Team (optional)" }))
			.not.toBeRequired();
		await screen.getByRole("button", { name: "Save account" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith("builtin:calendar", "saveAccount", {
				provider: KEYED.key,
				label: "Sailing",
				fields: { club: "sailing", key: "k-1", team: "" },
			}),
		);
		// The form is empty again, for another account.
		await expect
			.element(screen.getByRole("textbox", { name: "Name" }))
			.toHaveValue("");
	});

	it("goes to the page of a service that signs people in there", async () => {
		const leave = vi.spyOn(window, "open").mockReturnValue(null);
		const { screen, call } = await mount();
		await settle();
		await screen
			.getByRole("combobox", { name: "Service" })
			.selectOptions(PAGED.key);
		expect(
			screen.getByRole("button", { name: "Test connection" }).query(),
		).toBeNull();
		await screen.getByRole("textbox", { name: "Name" }).fill("Mine");
		await screen
			.getByRole("button", { name: "Sign in at Cloud calendar" })
			.click();
		await vi.waitFor(() =>
			expect(leave).toHaveBeenCalledWith(
				"https://cloud.example.org/mine",
				"_self",
			),
		);
		expect(call).toHaveBeenCalledWith("builtin:calendar", "signIn", {
			provider: PAGED.key,
			label: "Mine",
			fields: {},
		});
		await expectNoAxeViolations(screen.container);
	});

	it("signs in again for a shared account that is being changed, and cancels the change", async () => {
		const leave = vi.spyOn(window, "open").mockReturnValue(null);
		const { screen, call } = await mount({
			scope: "shared",
			accounts: [account({ scope: "shared", provider: PAGED.key, values: [] })],
		});
		await settle();
		await screen.getByRole("button", { name: "Edit account Rowing" }).click();
		await screen
			.getByRole("button", { name: "Sign in again at Cloud calendar" })
			.click();
		await vi.waitFor(() =>
			expect(leave).toHaveBeenCalledWith(
				"https://cloud.example.org/shared",
				"_self",
			),
		);
		expect(call).toHaveBeenCalledWith("builtin:calendar", "signInShared", {
			id: "acc-1",
			provider: PAGED.key,
			label: "Rowing",
			fields: {},
		});
		await screen.getByRole("button", { name: "Test connection" }).click();
		await vi.waitFor(() =>
			expect(call).toHaveBeenCalledWith(
				"builtin:calendar",
				"testSharedAccount",
				{ id: "acc-1", provider: PAGED.key, fields: {} },
			),
		);
		await screen.getByRole("button", { name: "Cancel" }).click();
		await expect
			.element(screen.getByRole("heading", { name: "Add a shared account" }))
			.toBeInTheDocument();
	});

	it("says that the service of an account is off: it can only be removed", async () => {
		const { screen } = await mount({
			accounts: [account({ provider: "example:gone/x", available: false })],
			services: [KEYED],
		});
		await settle();
		await expect
			.element(screen.getByText(/service of this account is switched off/))
			.toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: "Edit account Rowing" }).query(),
		).toBeNull();
		await expect
			.element(screen.getByRole("button", { name: "Remove account" }))
			.toBeInTheDocument();
		// One service leaves nothing to choose.
		expect(
			screen.getByRole("combobox", { name: "Service" }).query(),
		).toBeNull();
		await expectNoAxeViolations(screen.container);
	});

	it("shows no form while there is no service", async () => {
		const { screen } = await mount({ accounts: [], services: [] });
		await settle();
		expect(screen.getByRole("textbox", { name: "Name" }).query()).toBeNull();
	});

	it.each([
		["connected", /The account is connected\./],
		["expired", /That took too long/],
		["failed", /could not be connected/],
	])("says how a sign-in at a service went: %s", async (result, text) => {
		history.replaceState(null, "", `?calendar-account=${result}`);
		const { screen } = await mount();
		await settle();
		await expect.element(screen.getByText(text)).toBeInTheDocument();
	});
});
