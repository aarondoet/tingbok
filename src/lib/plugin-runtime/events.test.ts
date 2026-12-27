import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { recordPluginEvent, startPluginRelay } from "./events.ts";

type Handler = (message: unknown) => void;

const fakes = vi.hoisted(() => ({
	handlers: new Map<string, (message: unknown) => void>(),
	publish: vi.fn(async () => {}),
	enqueue: vi.fn<(...args: unknown[]) => Promise<string | null>>(
		async () => "job",
	),
	warn: vi.fn(),
}));
vi.mock("../server/bus/index.ts", () => ({
	bus: () => ({
		publish: fakes.publish,
		subscribe: (channel: string, handler: Handler) => {
			fakes.handlers.set(channel, handler);
			return () => fakes.handlers.delete(channel);
		},
	}),
}));
vi.mock("../server/jobs/index.ts", () => ({
	jobs: () => ({ enqueue: fakes.enqueue }),
}));
vi.mock("../server/log.ts", () => ({ logger: { warn: fakes.warn } }));

beforeEach(() => {
	fakes.handlers.clear();
	vi.clearAllMocks();
});

describe("recording a plugin's event", () => {
	it("writes the plugin's outbox and tells the instances, in the same transaction", async () => {
		const execute = vi.fn<(query: SQL) => Promise<unknown[]>>(async () => []);
		const tx = { execute } as never;
		await recordPluginEvent(tx, {
			name: "builtin:todos/task-done",
			payload: { id: 1 },
		});
		const written = new PgDialect().sqlToQuery(execute.mock.calls[0]![0]);
		expect(written.sql).toContain('"plugin_builtin_todos"."_outbox"');
		expect(written.params).toContain("builtin:todos/task-done");
		expect(fakes.publish).toHaveBeenCalledExactlyOnceWith(
			tx,
			"plugin-events",
			"",
		);
	});
});

describe("the wake-up of the relay", () => {
	it("queues the relay when any instance recorded an event, once for all of them", () => {
		startPluginRelay();
		fakes.handlers.get("plugin-events")!({});
		expect(fakes.enqueue).toHaveBeenCalledExactlyOnceWith(
			"core:plugin-db/relay",
			{},
			{ singletonKey: "relay" },
		);
	});

	it("leaves the event to the relay's schedule when the queue does not take the job", async () => {
		fakes.enqueue.mockRejectedValueOnce(new Error("queue is down"));
		startPluginRelay();
		fakes.handlers.get("plugin-events")!({});
		await vi.waitFor(() => expect(fakes.warn).toHaveBeenCalledOnce());
	});

	it("does so as well when the queue has not started", async () => {
		fakes.enqueue.mockImplementationOnce(() => {
			throw new Error("The job queue was used before start()");
		});
		startPluginRelay();
		fakes.handlers.get("plugin-events")!({});
		await vi.waitFor(() => expect(fakes.warn).toHaveBeenCalledOnce());
	});
});
