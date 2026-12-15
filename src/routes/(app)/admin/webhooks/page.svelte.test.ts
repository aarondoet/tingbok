import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import WithConfirmations from "../../../../../tests/helpers/WithConfirmations.svelte";
import { remote } from "../../../../../tests/helpers/webhook-remote.ts";
import { setContextProvider } from "#lib/i18n/runtime.ts";
import Page from "./+page.svelte";

vi.mock(
	"#lib/remote/webhooks.remote.ts",
	async () =>
		(await import("../../../../../tests/helpers/webhook-remote.ts"))
			.webhookRemote,
);

const endpoint = (id: string, extra: object = {}) => ({
	id,
	url: `https://hooks.example.org/${id}`,
	events: ["agenda.locked", "protocol.created"],
	enabled: true,
	pendingCount: 0,
	deadCount: 0,
	...extra,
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
		remote.endpoints = [];
		remote.deliveries = {};
		remote.created = undefined;
		remote.rotated = undefined;
		remote.saved = {};
		remote.issues = {};
		remote.calls = [];
	});
}

describe("the webhooks page in English", () => {
	useLanguage("en");

	it("lists every endpoint with its events, state and delivery counts", async () => {
		remote.endpoints = [
			endpoint("a", { pendingCount: 2, deadCount: 1 }),
			endpoint("b", { enabled: false }),
		];
		const screen = await render(WithConfirmations, { component: Page });
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Webhooks" }))
			.toBeVisible();
		const table = screen.getByRole("table", {
			name: "Webhook endpoints with their events, state and delivery counts",
		});
		const rows = table.getByRole("row");
		await expect
			.element(rows.nth(1).getByRole("cell").nth(0))
			.toHaveTextContent("https://hooks.example.org/a");
		await expect
			.element(rows.nth(1).getByRole("cell").nth(1))
			.toHaveTextContent("agenda.locked, protocol.created");
		await expect
			.element(rows.nth(1).getByRole("cell").nth(2))
			.toHaveTextContent("On");
		await expect
			.element(rows.nth(1).getByRole("cell").nth(3))
			.toHaveTextContent("2 pending, 1 failed");
		await expect
			.element(rows.nth(2).getByRole("cell").nth(2))
			.toHaveTextContent("Off");
		await expect
			.element(screen.getByRole("button", { name: "Replace secret" }).first())
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("says so when there are no endpoints yet", async () => {
		const screen = await render(Page);
		await expect
			.element(screen.getByText("No webhook endpoints yet."))
			.toBeVisible();
	});

	it("shows the secret of an endpoint just added, once, in a status region", async () => {
		remote.created = { id: "c", secret: "whsec_shown-once" };
		const screen = await render(Page);
		await expect.element(screen.getByText("whsec_shown-once")).toBeVisible();
		await expect
			.element(screen.getByRole("status").getByText("Endpoint added"))
			.toBeVisible();
	});

	it("shows the new secret of a replaced endpoint", async () => {
		remote.endpoints = [endpoint("a")];
		remote.rotated = "whsec_replaced";
		const screen = await render(Page);
		await expect.element(screen.getByText("whsec_replaced")).toBeVisible();
	});

	it("shows a field's problem beside the field of the new endpoint", async () => {
		remote.issues = {
			url: [{ message: "The address must start with https://." }],
		};
		const screen = await render(Page);
		await expect
			.element(screen.getByText("The address must start with https://."))
			.toBeVisible();
		remote.issues = {};
	});

	it("confirms that an edit was saved", async () => {
		remote.endpoints = [endpoint("a")];
		remote.saved = { a: { saved: true } };
		const screen = await render(Page);
		await expect
			.element(screen.getByRole("status").getByText("Saved."))
			.toBeVisible();
	});

	it("starts a new endpoint on: its switch is ticked before anyone touches it", async () => {
		const screen = await render(Page);
		await expect
			.element(
				screen.getByRole("checkbox", { name: "Send events to this endpoint" }),
			)
			.toBeChecked();
	});

	it("opens an endpoint's edit form with its saved events and switch", async () => {
		remote.endpoints = [endpoint("a", { enabled: false })];
		remote.saved = { a: { saved: true } };
		const screen = await render(Page);
		const input = (selector: string) =>
			screen.container.querySelector<HTMLInputElement>(`details ${selector}`);
		await expect.poll(() => input('input[name="enabled"]')).not.toBeNull();
		expect(input('input[name="events"][value="agenda.locked"]')?.checked).toBe(
			true,
		);
		expect(
			input('input[name="events"][value="protocol.created"]')?.checked,
		).toBe(true);
		expect(input('input[name="enabled"]')?.checked).toBe(false);
	});

	it("summarises each endpoint's edit form by its address", async () => {
		remote.endpoints = [endpoint("a")];
		const screen = await render(Page);
		await expect
			.element(screen.getByText("Change https://hooks.example.org/a"))
			.toBeVisible();
	});

	it("asks before replacing a secret: Cancel keeps it, confirming replaces it", async () => {
		remote.endpoints = [endpoint("a")];
		const screen = await render(WithConfirmations, { component: Page });
		await screen.getByRole("button", { name: "Replace secret" }).click();
		const dialog = screen.getByRole("dialog", {
			name: "Replace the secret of this endpoint?",
		});
		await expect.element(dialog).toBeVisible();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(remote.calls).toEqual([]);

		await screen.getByRole("button", { name: "Replace secret" }).click();
		await dialog
			.getByRole("button", { name: "Replace secret", exact: true })
			.click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(remote.calls).toEqual(["rotate:a"]);
	});

	it("asks before deleting an endpoint: Cancel keeps it, confirming deletes it", async () => {
		remote.endpoints = [endpoint("a")];
		const screen = await render(WithConfirmations, { component: Page });
		await screen.getByRole("button", { name: "Delete", exact: true }).click();
		const dialog = screen.getByRole("dialog", {
			name: "Delete this endpoint?",
		});
		await expect.element(dialog).toBeVisible();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		expect(remote.calls).toEqual([]);

		await screen.getByRole("button", { name: "Delete", exact: true }).click();
		await dialog.getByRole("button", { name: "Delete endpoint" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(remote.calls).toEqual(["delete:a"]);
	});
});

describe("the webhooks page in German", () => {
	useLanguage("de");

	it("uses the German messages", async () => {
		const screen = await render(Page);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Webhooks" }))
			.toBeVisible();
		await expect
			.element(screen.getByText("Noch keine Webhook-Endpunkte."))
			.toBeVisible();
	});
});
