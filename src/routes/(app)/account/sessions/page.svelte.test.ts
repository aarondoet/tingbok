import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../../../tests/helpers/pointer.ts";
import { setContextProvider } from "#lib/i18n/runtime.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { EndOtherSessions } from "#lib/remote/session.schema.ts";
import WithConfirmations from "../../../../../tests/helpers/WithConfirmations.svelte";
import Page from "./+page.svelte";

const FIREFOX =
	"Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
const session = (id: string, extra: object = {}) => ({
	id,
	current: false,
	browser: null,
	userAgent: null,
	ipAddress: null,
	startedAt: Temporal.Instant.from("2026-12-02T08:00:00Z"),
	expiresAt: Temporal.Instant.from("2026-12-09T08:00:00Z"),
	...extra,
});

// The remote functions as the page sees them: the query's sessions and the form's state.
const remote = vi.hoisted(() => ({
	list: [] as unknown[],
	result: undefined as { ended: number } | undefined,
	preflight: undefined as unknown,
	submitted: 0,
}));
vi.mock("#lib/remote/session.remote.ts", () => ({
	sessions: () => Promise.resolve(remote.list),
	endOtherSessions: {
		get result() {
			return remote.result;
		},
		pending: 0,
		fields: { allIssues: () => [] },
		// As SvelteKit's: the submit event goes to the callback instead of the server.
		enhance: (callback: (instance: unknown) => unknown) => ({
			method: "POST",
			action: "?/remote=end-other-sessions",
			onsubmit: (event: SubmitEvent) => {
				event.preventDefault();
				void callback({
					element: event.currentTarget,
					submit: () => {
						remote.submitted++;
						return Object.assign(Promise.resolve(true), {
							updates: () => {},
						});
					},
				});
			},
		}),
		preflight(schema: unknown) {
			remote.preflight = schema;
			return this;
		},
	},
}));

const ALL = [
	session("here", {
		current: true,
		browser: { browser: "Firefox", system: "Linux" },
		userAgent: FIREFOX,
		ipAddress: "192.0.2.1",
	}),
	session("curl", { userAgent: "curl/8.11.0" }),
	session("unknown"),
];

function useLanguage(locale: string) {
	beforeEach(() =>
		setContextProvider(() => ({
			locale,
			sources: [0],
			epoch: 0,
			timeZone: "Europe/Berlin",
		})),
	);
	afterEach(() => {
		setContextProvider(() => undefined);
		remote.result = undefined;
	});
}

describe("the sessions page in English", () => {
	useLanguage("en");

	it("lists every session and offers to sign out everywhere else", async () => {
		remote.list = ALL;
		const screen = await render(Page);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Sessions" }))
			.toBeVisible();
		const table = screen.getByRole("table", { name: "Active sessions" });
		const rows = table.getByRole("row");
		const cells = (row: number) => rows.nth(row).getByRole("cell");
		await expect
			.element(cells(1).nth(0))
			.toHaveTextContent("Firefox on Linux This browser");
		await expect.element(cells(1).nth(1)).toHaveTextContent("192.0.2.1");
		await expect
			.element(cells(1).nth(2))
			.toHaveTextContent("Dec 2, 2026, 9:00 AM");
		await expect
			.element(cells(1).nth(3))
			.toHaveTextContent("Dec 9, 2026, 9:00 AM");
		await expect.element(cells(2).nth(0)).toHaveTextContent("curl/8.11.0");
		await expect.element(cells(2).nth(1)).toHaveTextContent("Unknown");
		await expect.element(cells(3).nth(0)).toHaveTextContent("Unknown browser");
		// The form checks its input with the schema the server revalidates with.
		expect(remote.preflight).toBe(EndOtherSessions);
		const button = screen.getByRole("button", {
			name: "Sign out everywhere else",
		});
		await userEvent.tab();
		await userEvent.tab();
		await expect.element(button).toBeVisible();
		await forEachPointer(async (mode) => {
			const { height } = button.element().getBoundingClientRect();
			expect(height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
		});
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("asks before signing out everywhere else: Cancel keeps everything, confirming sends it", async () => {
		remote.list = ALL;
		const screen = await render(WithConfirmations, { component: Page });
		await screen
			.getByRole("button", { name: "Sign out everywhere else" })
			.click();
		const dialog = screen.getByRole("dialog", {
			name: "Sign out on every other browser?",
		});
		await expect.element(dialog).toBeVisible();
		await expect
			.element(dialog.getByRole("button", { name: "Cancel" }))
			.toHaveFocus();
		await expect
			.element(
				dialog.getByText(
					"Every other browser and device is signed out at once and must sign in again. This browser stays signed in.",
				),
			)
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(remote.submitted).toBe(0);

		const action = screen.getByRole("button", {
			name: "Sign out everywhere else",
		});
		await action.click();
		await dialog
			.getByRole("button", { name: "Sign out everywhere else" })
			.click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(remote.submitted).toBe(1);
	});

	it("says how many sessions ended", async () => {
		remote.list = [ALL[0]];
		remote.result = { ended: 2 };
		const screen = await render(Page);
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("Signed out on 2 other sessions.");
		await expect
			.element(screen.getByText("You are not signed in anywhere else."))
			.toBeVisible();
		expect(
			screen
				.getByRole("button", { name: "Sign out everywhere else" })
				.elements(),
		).toHaveLength(0);
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});

describe("the sessions page in German", () => {
	useLanguage("de");

	it("names the browser and system and the current session", async () => {
		remote.list = ALL;
		remote.result = { ended: 1 };
		const screen = await render(Page);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Anmeldungen" }))
			.toBeVisible();
		await expect.element(screen.getByText("Firefox unter Linux")).toBeVisible();
		await expect.element(screen.getByText("Dieser Browser")).toBeVisible();
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("1 andere Anmeldung beendet.");
		await expect
			.element(screen.getByRole("button", { name: "Überall sonst abmelden" }))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});
