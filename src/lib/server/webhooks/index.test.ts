import { describe, expect, it } from "vitest";
import { outboxHandlers } from "../outbox/registry.ts";
import { subscribeWebhooks, WEBHOOK_HANDLER, webhookStub } from "./index.ts";

describe("the webhook subsystem stub", () => {
	it("is an outbox handler that acknowledges the events subscribed to it", async () => {
		expect(outboxHandlers.get(WEBHOOK_HANDLER)).toBe(webhookStub);
		subscribeWebhooks("builtin:todos/task-done");
		expect(outboxHandlers.forEvent("builtin:todos/task-done")).toEqual([
			webhookStub,
		]);
		await expect(
			webhookStub.handle(
				{
					id: "e1",
					name: "builtin:todos/task-done",
					payload: {},
					createdAt: {} as never,
				},
				{ attempt: 0 },
			),
		).resolves.toBeUndefined();
	});
});
