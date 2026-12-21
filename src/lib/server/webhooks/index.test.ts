import { NO_OUTBOUND_POLICY } from "#lib/server/http/outbound-policy.ts";
import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { outboxHandlers } from "../outbox/registry.ts";
import { CORE_WEBHOOK_EVENTS, knownEventTypes } from "./events.ts";
import {
	dataOf,
	registerWebhookDeps,
	subscribeWebhooks,
	WEBHOOK_HANDLER,
	webhookHandler,
} from "./index.ts";
import type { WebhookDeps } from "./deliver.ts";

const facts = {
	protocolId: "0194f0a0-0000-7000-8000-000000000001",
	slug: "board-2026-01-05",
	typeId: "0194f0a0-0000-7000-8000-000000000002",
	typeName: "Board meeting",
	date: "2026-01-05",
};

/** Dependencies for a test that never reads the database (every payload carries its facts). */
function deps(): WebhookDeps {
	return {
		database: {
			select: () => {
				throw new Error("no database in this test");
			},
		} as unknown as WebhookDeps["database"],
		jobs: { enqueue: vi.fn(async () => "job") },
		hooks: {
			run: vi.fn(async () => undefined),
		} as unknown as WebhookDeps["hooks"],
		clock: () => ({}) as never,
		settingsKey: new Uint8Array(32),
		policy: NO_OUTBOUND_POLICY,
		publicUrl: "https://example.org",
	};
}

const event = (name: string, payload: unknown) => ({
	id: "0194f0a0-0000-7000-8000-0000000000ff",
	name,
	payload,
	createdAt: {} as never,
});

describe("the webhook handler", () => {
	it("is the core handler, subscribed to every core event", () => {
		registerWebhookDeps(deps);
		expect(outboxHandlers.get(WEBHOOK_HANDLER)).toBe(webhookHandler);
		expect([...webhookHandler.events].sort()).toEqual(
			CORE_WEBHOOK_EVENTS.map((entry) => entry.outbox).sort(),
		);
	});

	it("subscribes a plugin event to the same handler", () => {
		subscribeWebhooks("builtin:todos/task-done");
		expect(outboxHandlers.forEvent("builtin:todos/task-done")).toEqual([
			webhookHandler,
		]);
		expect(knownEventTypes()).toContain("builtin:todos/task-done");
	});

	it("refuses to run before the dependencies are registered", async () => {
		registerWebhookDeps(undefined as never);
		await expect(
			webhookHandler.handle(event("core:protocol.created", facts), {
				attempt: 0,
			}),
		).rejects.toThrow(/not registered/);
	});
});

describe("the data of an event", () => {
	it("builds a protocol's data from the facts its change carried", async () => {
		const data = await dataOf(event("core:protocol.created", facts), deps());
		expect(data).toEqual({
			protocolId: facts.protocolId,
			typeId: facts.typeId,
			title: "Board meeting, 2026-01-05",
			date: "2026-01-05",
			url: "https://example.org/protocols/board-2026-01-05",
		});
	});

	it("adds the status change to a status event", async () => {
		const data = await dataOf(
			event("core:protocol.status-change", {
				...facts,
				from: "planned",
				to: "draft",
			}),
			deps(),
		);
		expect(data).toMatchObject({ from: "planned", to: "draft" });
	});

	it("adds the lock time to an agenda lock, and the id and access to an attachment", async () => {
		expect(
			await dataOf(
				event("core:agenda.lock", { ...facts, at: "2026-01-05T10:00:00Z" }),
				deps(),
			),
		).toMatchObject({ lockedAt: "2026-01-05T10:00:00Z" });
		expect(
			await dataOf(
				event("core:attachment.added", {
					...facts,
					attachmentId: "0194f0a0-0000-7000-8000-000000000009",
					access: "public",
				}),
				deps(),
			),
		).toMatchObject({
			attachmentId: "0194f0a0-0000-7000-8000-000000000009",
			access: "public",
		});
	});

	it("passes a plugin's data through unchanged", async () => {
		const payload = { taskId: "t1" };
		expect(
			await dataOf(event("builtin:todos/task-done", payload), deps()),
		).toBe(payload);
	});

	it("takes the plugin.enabled data as it is, checked by its schema", async () => {
		expect(
			await dataOf(
				event("core:plugin.enabled", {
					pluginId: "builtin:todos",
					version: "1.0.0",
				}),
				deps(),
			),
		).toEqual({ pluginId: "builtin:todos", version: "1.0.0" });
	});

	it("refuses data its schema does not accept (a malformed id)", async () => {
		await expect(
			dataOf(
				event("core:protocol.created", { ...facts, protocolId: "not-an-id" }),
				deps(),
			),
		).rejects.toBeInstanceOf(v.ValiError);
	});
});

describe("a protocol event whose protocol has no date", () => {
	it("carries a null date, and the type name as its title", async () => {
		const data = await dataOf(
			event("core:protocol.created", {
				protocolId: facts.protocolId,
				slug: facts.slug,
				typeId: facts.typeId,
				typeName: facts.typeName,
			}),
			deps(),
		);
		expect(data).toMatchObject({ date: null, title: "Board meeting" });
	});
});
