import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import WithConfirmations from "../../../../../tests/helpers/WithConfirmations.svelte";
import { setContextProvider } from "#lib/i18n/runtime.ts";
import { Temporal } from "#lib/time/temporal.ts";
import Page from "./+page.svelte";

const key = (id: string, extra: object = {}) => ({
	id,
	name: `Key ${id}`,
	start: "tbk_abcdefgh",
	scopes: ["core:protocol.edit", "core:protocol.read"],
	createdAt: Temporal.Instant.from("2026-12-10T08:00:00Z"),
	expiresAt: null,
	revokedAt: null,
	lastUsedAt: null,
	status: "active",
	...extra,
});

// The remote functions as the page sees them: the admin list, the scope choices and the forms.
const remote = vi.hoisted(() => ({
	list: [] as unknown[],
	created: undefined as
		{ id: string; name: string; secret: string } | undefined,
	revoked: [] as string[],
	issues: {} as Record<string, { message: string }[]>,
}));
vi.mock("#lib/remote/api-keys.remote.ts", () => {
	const field = (name: string) => ({
		as: (type: string) => ({ name, type }),
		issues: () => remote.issues[name],
	});
	const formLike = (extra: object = {}) => ({
		method: "POST",
		action: "?/remote=api-keys",
		pending: 0,
		fields: {
			name: field("name"),
			scopes: field("scopes"),
			expiry: field("expiry"),
			until: field("until"),
			keyId: field("keyId"),
			allIssues: () => [],
		},
		preflight(this: unknown) {
			return this;
		},
		enhance: (callback: (instance: unknown) => unknown) => ({
			method: "POST",
			action: "?/remote=api-keys",
			onsubmit: (event: SubmitEvent) => {
				event.preventDefault();
				void callback({
					element: event.currentTarget,
					submit: () =>
						Object.assign(Promise.resolve(true), { updates: () => {} }),
				});
			},
		}),
		...extra,
	});
	return {
		apiKeys: () => Promise.resolve(remote.list),
		apiKeyScopes: () =>
			Promise.resolve([
				{ id: "core:protocol.edit", label: "Edit protocols" },
				{ id: "core:protocol.read", label: "Read public protocols" },
			]),
		createApiKey: Object.defineProperty(formLike(), "result", {
			get: () => remote.created,
		}),
		revokeApiKey: {
			...formLike(),
			for: (id: string) =>
				formLike({
					result: undefined,
					enhance: (callback: (instance: unknown) => unknown) => ({
						method: "POST",
						action: "?/remote=revoke",
						onsubmit: (event: SubmitEvent) => {
							event.preventDefault();
							// As SvelteKit's: the submit runs only once the dialog confirms.
							void callback({
								element: event.currentTarget,
								submit: () => {
									remote.revoked.push(id);
									return Object.assign(Promise.resolve(true), {
										updates: () => {},
									});
								},
							});
						},
					}),
				}),
		},
	};
});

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
		remote.created = undefined;
		remote.revoked = [];
	});
}

describe("the API keys page in English", () => {
	useLanguage("en");

	it("lists every key with its status, permissions and dates, and offers to revoke the live ones", async () => {
		remote.list = [
			key("a"),
			key("b", {
				status: "revoked",
				revokedAt: Temporal.Instant.from("2026-12-11T08:00:00Z"),
			}),
			key("c", {
				expiresAt: Temporal.Instant.from("2027-01-15T08:00:00Z"),
				lastUsedAt: Temporal.Instant.from("2026-12-14T08:00:00Z"),
			}),
		];
		const screen = await render(WithConfirmations, { component: Page });
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "API keys" }))
			.toBeVisible();
		const table = screen.getByRole("table", {
			name: "API keys with their permissions, expiry and last use",
		});
		const rows = table.getByRole("row");
		const cells = (row: number) => rows.nth(row).getByRole("cell");
		await expect.element(cells(1).nth(0)).toHaveTextContent("Key a");
		await expect.element(cells(1).nth(1)).toHaveTextContent("tbk_abcdefgh…");
		await expect
			.element(cells(1).nth(2))
			.toHaveTextContent("Edit protocols, Read public protocols");
		await expect.element(cells(1).nth(3)).toHaveTextContent("Active");
		await expect.element(cells(1).nth(4)).toHaveTextContent("Never");
		await expect.element(cells(1).nth(5)).toHaveTextContent("Not used yet");
		await expect.element(cells(2).nth(3)).toHaveTextContent("Revoked");
		await expect.element(cells(3).nth(4)).not.toHaveTextContent("Never");
		await expect.element(cells(3).nth(5)).not.toHaveTextContent("Not used yet");
		// Only the live keys (a and c) offer the revoke button; the revoked key does not.
		expect(
			await screen.getByRole("button", { name: "Revoke" }).elements(),
		).toHaveLength(2);
		await expect
			.element(cells(3).getByRole("button", { name: "Revoke" }))
			.toBeVisible();
		await expect
			.element(cells(2).getByRole("button", { name: "Revoke" }))
			.not.toBeInTheDocument();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("shows a field's problem beside the field", async () => {
		remote.list = [];
		remote.issues = {
			until: [{ message: "Pick a date after today." }],
		};
		const screen = await render(Page);
		await expect
			.element(screen.getByText("Pick a date after today."))
			.toBeVisible();
		remote.issues = {};
	});

	it("shows a scope the form no longer offers by its id", async () => {
		remote.list = [key("d", { scopes: ["plugin:gone.action"] })];
		const screen = await render(Page);
		await expect.element(screen.getByText("plugin:gone.action")).toBeVisible();
	});

	it("shows the secret of a key just created, once", async () => {
		remote.list = [];
		remote.created = {
			id: "c",
			name: "Printer",
			secret: "tbk_secret-shown-once",
		};
		const screen = await render(Page);
		await expect
			.element(screen.getByText("tbk_secret-shown-once"))
			.toBeVisible();
		await expect
			.element(screen.getByText("Key created: copy the secret now"))
			.toBeVisible();
		await expect.element(screen.getByText("No API keys yet.")).toBeVisible();
	});

	it("asks before revoking: Cancel keeps the key, confirming sends the revocation", async () => {
		remote.list = [key("a")];
		const screen = await render(WithConfirmations, { component: Page });
		await screen.getByRole("button", { name: "Revoke" }).click();
		const dialog = screen.getByRole("dialog", {
			name: "Revoke this key?",
		});
		await expect.element(dialog).toBeVisible();
		await expect
			.element(dialog.getByRole("button", { name: "Cancel" }))
			.toHaveFocus();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(remote.revoked).toEqual([]);

		await screen.getByRole("button", { name: "Revoke" }).click();
		await dialog.getByRole("button", { name: "Revoke", exact: true }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(remote.revoked).toEqual(["a"]);
	});
});
