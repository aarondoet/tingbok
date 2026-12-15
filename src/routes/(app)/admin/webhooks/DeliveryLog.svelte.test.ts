import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { remote } from "../../../../../tests/helpers/webhook-remote.ts";
import { setContextProvider } from "#lib/i18n/runtime.ts";
import { Temporal } from "#lib/time/temporal.ts";
import DeliveryLog from "./DeliveryLog.svelte";

vi.mock(
	"#lib/remote/webhooks.remote.ts",
	async () =>
		(await import("../../../../../tests/helpers/webhook-remote.ts"))
			.webhookRemote,
);

const delivery = (id: string, extra: object = {}) => ({
	id,
	type: "protocol.created",
	state: "delivered",
	attempts: 1,
	lastStatus: 204,
	lastError: null,
	createdAt: Temporal.Instant.from("2026-12-14T08:00:00Z"),
	...extra,
});

beforeEach(() =>
	setContextProvider(() => ({
		locale: "en",
		sources: [0],
		epoch: 0,
		timeZone: "Europe/Berlin",
	})),
);
afterEach(() => {
	setContextProvider(() => undefined);
	remote.deliveries = {};
	remote.redelivered = {};
	remote.calls = [];
});

describe("the delivery log of an endpoint", () => {
	it("shows each delivery with its event, state, attempts and last answer", async () => {
		remote.deliveries = {
			e: [
				delivery("d1"),
				delivery("d2", {
					state: "dead",
					attempts: 9,
					lastStatus: 500,
					lastError: "The receiver answered 500",
				}),
				delivery("waiting", {
					state: "pending",
					attempts: 0,
					lastStatus: null,
				}),
			],
		};
		const screen = await render(DeliveryLog, { endpointId: "e" });
		await expect
			.element(screen.getByRole("heading", { level: 2, name: "Deliveries" }))
			.toBeVisible();
		const rows = screen.getByRole("table").getByRole("row");
		await expect
			.element(rows.nth(1).getByRole("cell").nth(1))
			.toHaveTextContent("protocol.created");
		await expect
			.element(rows.nth(1).getByRole("cell").nth(2))
			.toHaveTextContent("Delivered");
		await expect
			.element(rows.nth(2).getByRole("cell").nth(2))
			.toHaveTextContent("Failed");
		await expect
			.element(rows.nth(2).getByRole("cell").nth(3))
			.toHaveTextContent("9");
		await expect
			.element(rows.nth(2).getByRole("cell").nth(4))
			.toHaveTextContent("500");
		// A delivery that has not been answered yet shows dashes for its answer and its error.
		await expect
			.element(rows.nth(3).getByRole("cell").nth(2))
			.toHaveTextContent("Waiting");
		await expect
			.element(rows.nth(3).getByRole("cell").nth(4))
			.toHaveTextContent("—");
		await expect
			.element(rows.nth(2).getByRole("cell").nth(5))
			.toHaveTextContent("The receiver answered 500");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("offers to send again only the failed and the vetoed deliveries", async () => {
		remote.deliveries = {
			e: [
				delivery("ok"),
				delivery("dead", { state: "dead" }),
				delivery("vetoed", { state: "vetoed" }),
				delivery("waiting", { state: "pending" }),
			],
		};
		const screen = await render(DeliveryLog, { endpointId: "e" });
		await expect
			.element(screen.getByRole("button", { name: "Send again" }).first())
			.toBeVisible();
		expect(
			await screen.getByRole("button", { name: "Send again" }).elements(),
		).toHaveLength(2);
	});

	it("says so when a delivery is queued again, and when it already waits", async () => {
		remote.deliveries = { e: [delivery("dead", { state: "dead" })] };
		remote.redelivered = { dead: { queued: true } };
		const queued = await render(DeliveryLog, { endpointId: "e" });
		await expect.element(queued.getByText("Queued again.")).toBeVisible();
		queued.unmount();

		remote.redelivered = { dead: { queued: false } };
		const waiting = await render(DeliveryLog, { endpointId: "e" });
		await expect
			.element(
				waiting.getByText("This delivery is already waiting to be sent."),
			)
			.toBeVisible();
	});

	it("sends a failed delivery again when the button is pressed", async () => {
		remote.deliveries = { e: [delivery("dead", { state: "dead" })] };
		const screen = await render(DeliveryLog, { endpointId: "e" });
		await screen.getByRole("button", { name: "Send again" }).click();
		expect(remote.calls).toEqual(["redeliver:dead"]);
	});

	it("says so when there are no deliveries", async () => {
		remote.deliveries = { e: [] };
		const screen = await render(DeliveryLog, { endpointId: "e" });
		await expect.element(screen.getByText("No deliveries yet.")).toBeVisible();
	});
});
