import type { PluginId } from "@tingbok/plugin-sdk";
import { liveKey } from "@tingbok/plugin-sdk/runtime";
import * as v from "valibot";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	getTimezone,
	resolveInstanceZone,
	setTimezoneResolver,
} from "#lib/time/timezone.ts";
import { auditHookFailed } from "../server/audit/core.ts";
import { logger } from "../server/log.ts";
import { outboxHandlers } from "../server/outbox/index.ts";
import { acting } from "./acting.ts";
import {
	activePluginIds,
	connectTimezoneHook,
	datasets,
	hookEngine,
	recordDeadLetter,
	registrations,
	setActivePlugins,
} from "./instance.ts";

vi.mock("../server/audit/core.ts", () => ({
	auditHookFailed: vi.fn(async () => undefined),
}));
vi.mock("../server/db/index.ts", () => ({ db: () => "the-pool" }));
const publish = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../server/bus/index.ts", () => ({ bus: () => ({ publish }) }));
vi.mock("../server/startup.ts", () => ({ config: () => ({}) }));
vi.mock("./db.ts", () => ({
	pluginDb: () => ({
		transaction: async (fn: (tx: unknown) => unknown) => fn("TX"),
	}),
}));
vi.mock("../server/outbox/index.ts", () => ({
	emit: vi.fn(async () => "event"),
	outboxHandlers: {
		register: vi.fn(),
		forEvent: () => [],
		get: () => undefined,
	},
}));

const PLUGIN = "test:instance" as PluginId;

afterEach(() => {
	setActivePlugins([]);
	setTimezoneResolver(undefined);
	hookEngine.removePlugin(PLUGIN);
	vi.restoreAllMocks();
});

describe("the events of the engine", () => {
	it("records a core point in the core outbox and a plugin's own point in the plugin's outbox", async () => {
		const { emit } = await import("../server/outbox/index.ts");
		setActivePlugins([PLUGIN]);
		const hooks = hookEngine.hooksFor(PLUGIN);
		const point = hooks.defineHook("thing.done", v.object({ n: v.number() }));
		const execute = vi.fn(async () => []);
		const tx = { execute } as never;
		await hookEngine.run(point as never, { n: 1 }, { tx });
		expect(execute).toHaveBeenCalledTimes(1);
		expect(publish).toHaveBeenCalledExactlyOnceWith(tx, "plugin-events", "");
		expect(emit).not.toHaveBeenCalled();
		await hookEngine.run(
			"user.created",
			{ userId: "u", name: "N", email: "e", locale: "en" },
			{ tx },
		);
		expect(emit).toHaveBeenCalledWith(
			tx,
			expect.objectContaining({ name: "core:user.created" }),
		);
	});
});

describe("live topics", () => {
	it("tells every instance about a change in the plugin's own transaction", async () => {
		publish.mockClear();
		const tx = {} as never;
		const { live } = registrations.registrar(PLUGIN);
		live.define("item", {
			params: v.object({ id: v.string() }),
			allow: () => true,
		});
		try {
			await live.notify(tx, "item", { id: "a" });
			expect(publish).toHaveBeenCalledExactlyOnceWith(
				tx,
				"live",
				liveKey(`${PLUGIN}/item`, { id: "a" }),
			);
		} finally {
			registrations.forget(PLUGIN);
		}
	});
});

describe("datasets", () => {
	it("lists the datasets of the active plugins from the instance's registrations", () => {
		registrations.registrar(PLUGIN).datasets.register({
			name: "items",
			label: { key: "items" } as never,
			owners: ["person"],
			schemaVersion: 1,
			schema: v.object({}),
			list: async () => ({ refs: [] }),
			export: async () => [],
		});
		try {
			expect(datasets.all()).toEqual([]);
			setActivePlugins([PLUGIN]);
			expect(datasets.all().map((entry) => entry.key)).toEqual([
				`${PLUGIN}/items`,
			]);
		} finally {
			registrations.forget(PLUGIN);
		}
	});

	it("runs a data set's handlers at system level, whoever asks", async () => {
		const seen: unknown[] = [];
		registrations.registrar(PLUGIN).datasets.register({
			name: "items",
			label: { key: "items" } as never,
			owners: ["person"],
			schemaVersion: 1,
			schema: v.object({}),
			list: async (_query, { db }) => {
				seen.push(db, acting.current());
				return { refs: [] };
			},
			export: async () => [],
		});
		try {
			setActivePlugins([PLUGIN]);
			await acting.run({ kind: "anonymous" }, () =>
				datasets.list(`${PLUGIN}/items`, { limit: 10 }),
			);
			expect(seen).toEqual(["TX", { kind: "system" }]);
		} finally {
			registrations.forget(PLUGIN);
		}
	});
});

describe("setActivePlugins", () => {
	it("decides which plugins' hooks run", async () => {
		hookEngine.hooksFor(PLUGIN).collect("mention.suggest", () => []);
		expect(hookEngine.denies("permission.check", {})).toBe(false);
		setActivePlugins([PLUGIN]);
		hookEngine.hooksFor(PLUGIN).resolve("permission.check", () => false);
		expect(hookEngine.denies("permission.check", {})).toBe(true);
	});
});

describe("connectTimezoneHook", () => {
	it("lets a plugin give one meeting type its own zone", async () => {
		setActivePlugins([PLUGIN]);
		hookEngine
			.hooksFor(PLUGIN)
			.resolve("time.timezone", ({ typeId }) =>
				typeId === "berlin" ? "Europe/Berlin" : undefined,
			);
		connectTimezoneHook();
		expect(await getTimezone({ meetingType: { id: "berlin" } })).toBe(
			"Europe/Berlin",
		);
		expect(await getTimezone({ meetingType: { id: "other" } })).toBe(
			resolveInstanceZone().zone,
		);
	});

	it("passes the protocol and the user to the hook", async () => {
		setActivePlugins([PLUGIN]);
		const seen = vi.fn(() => undefined);
		hookEngine.hooksFor(PLUGIN).resolve("time.timezone", seen);
		connectTimezoneHook();
		await getTimezone({ protocol: { id: "p1" }, user: { id: "u1" } });
		expect(seen).toHaveBeenCalledWith(
			expect.objectContaining({
				protocolId: "p1",
				userId: "u1",
				typeId: undefined,
			}),
		);
	});

	it("logs an invalid zone and uses the instance zone", async () => {
		const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
		setActivePlugins([PLUGIN]);
		hookEngine.hooksFor(PLUGIN).resolve("time.timezone", () => "Not/AZone");
		connectTimezoneHook();
		expect(await getTimezone({ user: { id: "u1" } })).toBe(
			resolveInstanceZone().zone,
		);
		expect(warn).toHaveBeenCalledWith(
			{ zone: "Not/AZone" },
			"A time.timezone hook returned an invalid time zone; the instance zone is used",
		);
	});

	it("uses the engine it is given", async () => {
		const run = vi.fn(async () => "Asia/Tokyo");
		connectTimezoneHook({ core: { run } } as unknown as typeof hookEngine);
		expect(await getTimezone({ meetingType: { id: "t" } })).toBe("Asia/Tokyo");
		expect(run).toHaveBeenCalledWith("time.timezone", {
			protocolId: undefined,
			typeId: "t",
			userId: undefined,
		});
	});
});

describe("recordDeadLetter", () => {
	it("audits the dead delivery on the instance's pool", async () => {
		const details = {
			point: "user.deleted",
			owner: "core",
			handler: "h",
			error: "e",
		};
		await recordDeadLetter(details);
		expect(auditHookFailed).toHaveBeenCalledWith("the-pool", details);
	});
});

describe("activePluginIds", () => {
	it("reports the plugins that run, in the order they were set", () => {
		setActivePlugins([PLUGIN]);
		expect(activePluginIds()).toEqual([PLUGIN]);
		setActivePlugins([]);
	});
});

describe("after hooks", () => {
	type Registered = {
		handle: (
			received: { id: string; payload: unknown },
			attempt: { attempt: number },
		) => Promise<void>;
	};

	it("registers an after hook with the outbox, and delivers its events to the plugin", async () => {
		vi.mocked(outboxHandlers.register).mockClear();
		setActivePlugins([PLUGIN]);
		const handler = vi.fn(async () => undefined);
		hookEngine.hooksFor(PLUGIN).after("protocol.create", handler);
		const registered = vi.mocked(outboxHandlers.register).mock.calls.at(-1)![0];
		expect(registered).toEqual(
			expect.objectContaining({ events: [expect.any(String)] }),
		);
		await (registered as unknown as Registered).handle(
			{ id: "e1", payload: { id: "p1" } },
			{ attempt: 1 },
		);
		expect(handler).toHaveBeenCalledWith({ id: "p1" }, { id: "e1" });
	});

	it("does not register a handler the outbox already has", () => {
		vi.mocked(outboxHandlers.register).mockClear();
		vi.spyOn(outboxHandlers, "get").mockReturnValueOnce({} as never);
		hookEngine.hooksFor(PLUGIN).after("protocol.create", () => undefined);
		expect(outboxHandlers.register).not.toHaveBeenCalled();
	});
});
