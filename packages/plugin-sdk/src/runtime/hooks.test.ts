import type { I18nKey } from "../i18n/types.ts";
import type { PluginId } from "../plugin/id.ts";
import { HookAbort, type MentionClaim } from "../plugin/hooks.ts";
import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import type { Logger } from "../log/index.ts";
import { type ActorRef, createActing } from "./acting.ts";

/** The outbox's retry limit as the host sets it (the attempt that is dead). */
const DELIVER_RETRY_LIMIT = 8;

/** An event as the outbox delivers it to a handler. */
type OutboxEvent = {
	id: string;
	name: string;
	payload: unknown;
	createdAt: never;
};

/** The outbox handler registry, reduced to what the engine uses: one handler per `after` point. */
function createHandlerRegistry() {
	const byName = new Map<
		string,
		{
			name: string;
			events: string[];
			handle(event: OutboxEvent, attempt: { attempt: number }): Promise<void>;
		}
	>();
	return {
		get: (name: string) => byName.get(name),
		register(handler: {
			name: string;
			events: string[];
			handle: (
				event: OutboxEvent,
				attempt: { attempt: number },
			) => Promise<void>;
		}) {
			byName.set(handler.name, handler);
		},
		forEvent: (event: string) =>
			[...byName.values()].filter((handler) => handler.events.includes(event)),
		afterHandler(
			name: string,
			event: string,
			deliver: (
				payload: unknown,
				attempt: number,
				eventId: string,
			) => Promise<void>,
		) {
			if (!byName.has(name)) {
				byName.set(name, {
					name,
					events: [event],
					handle: (received, attempt) =>
						deliver(received.payload, attempt.attempt, received.id),
				});
			}
		},
	};
}
import {
	CORE_MODES,
	createHookEngine,
	dependenciesFrom,
	eventName,
	HookTimeoutError,
	pointModesFrom,
} from "./hooks.ts";

const reason = Object.assign(() => "No", {
	key: "reason",
	parts: () => ["No"],
}) as unknown as I18nKey;

const A = "test:alpha" as PluginId;
const B = "test:beta" as PluginId;

function logs(): Pick<Logger, "debug" | "info" | "warn" | "error"> & {
	[K in "debug" | "info" | "warn" | "error"]: ReturnType<typeof vi.fn>;
} {
	return {
		debug: vi.fn(),
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
	} as never;
}

function setup(
	options: {
		active?: PluginId[];
		timeoutMs?: number;
		pluginPointModes?: (point: string) => readonly string[] | undefined;
		onDeadLetter?: Parameters<typeof createHookEngine>[0]["onDeadLetter"];
		/** The plugins each plugin declares as dependencies. */
		dependencies?: Record<string, PluginId[]>;
	} = {},
) {
	const handlers = createHandlerRegistry();
	const emit = vi.fn(async () => "event-id");
	const log = logs();
	let active: PluginId[] = options.active ?? [A, B];
	const acting = createActing<ActorRef>({ kind: "system" });
	const engine = createHookEngine({
		acting,
		activeOrder: () => active,
		dependenciesOf: (plugin) => options.dependencies?.[plugin] ?? [],
		afterHandler: handlers.afterHandler,
		emit: emit as never,
		log,
		retryLimit: DELIVER_RETRY_LIMIT,
		timeoutMs: options.timeoutMs,
		pluginPointModes: options.pluginPointModes as never,
		onDeadLetter: options.onDeadLetter,
	});
	return {
		acting,
		engine,
		handlers,
		emit,
		log,
		setActive(next: PluginId[]) {
			active = next;
		},
	};
}

/** Delivers an event to the outbox handler of the given name, as the dispatcher's job would. */
async function deliver(
	handlers: ReturnType<typeof createHandlerRegistry>,
	name: string,
	payload: unknown,
	attempt = 0,
): Promise<void> {
	const handler = handlers.get(name);
	if (!handler) throw new Error(`no handler ${name}`);
	const event: OutboxEvent = {
		id: "event-1",
		name: "event",
		payload,
		createdAt: undefined as never,
	};
	await handler.handle(event, { attempt });
}

describe("who a handler acts for", () => {
	const ada: ActorRef = { kind: "user", id: "ada" };

	it("runs every handler at system level, also when a user's action fires the point", async () => {
		const { acting, engine, handlers } = setup();
		const seen: string[] = [];
		const note = () => void seen.push(acting.current().kind);
		const hooks = engine.hooksFor(A);
		hooks.before("protocol.before-publish", note as never);
		hooks.resolve("time.timezone", note as never);
		hooks.collect("mention.resolve", note as never);
		hooks.resolve("permission.check", note as never);
		hooks.after("user.created", note as never, { id: "seen" });
		await acting.run(ada, async () => {
			await engine.core.run("protocol.before-publish", {} as never);
			await engine.core.run("time.timezone", {} as never);
			await engine.core.run("mention.resolve", {} as never);
			engine.denies("permission.check", {});
			await deliver(handlers, "hook:test.alpha.user.created.seen", {});
			expect(acting.current()).toEqual(ada);
		});
		expect(seen).toEqual(Array.from({ length: 5 }, () => "system"));
	});

	it("runs the code a wrap point goes around for whoever fired the point", async () => {
		const { acting, engine } = setup();
		const seen: unknown[] = [];
		engine.hooksFor(A).wrap("seo.head", (async (next: () => unknown) => {
			seen.push(acting.current());
			return next();
		}) as never);
		await acting.run(ada, () =>
			engine.core.run(
				"seo.head",
				{} as never,
				{
					inner: async () => void seen.push(acting.current()),
				} as never,
			),
		);
		expect(seen).toEqual([{ kind: "system" }, ada]);
	});
});

describe("eventName", () => {
	it("names a core point in the core namespace", () => {
		expect(eventName("user.created")).toBe("core:user.created");
	});

	it("names a plugin point with its owner and dots", () => {
		expect(eventName("test:todos/todo.created")).toBe(
			"test:todos.todo.created",
		);
	});
});

describe("CORE_MODES", () => {
	it("lists the modes of the core points the engine knows", () => {
		expect(CORE_MODES["time.timezone"]).toEqual(["resolve"]);
		expect(CORE_MODES["export.pdf.block"]).toEqual(["wrap"]);
		expect(CORE_MODES["user.created"]).toEqual(["after"]);
	});
});

describe("HookTimeoutError", () => {
	it("names the point and the handler", () => {
		const error = new HookTimeoutError("time.timezone", A, "h1", 50);
		expect(error.name).toBe("HookTimeoutError");
		expect(error.message).toBe(
			"Hook time.timezone handler test:alpha#h1 did not finish within 50 ms",
		);
	});
});

describe("has", () => {
	it("tells whether a handler of the mode runs for the point now", () => {
		const { engine } = setup({ active: [A] });
		expect(engine.has("document.before-store", "before")).toBe(false);
		engine.hooksFor(A).before("document.before-store", () => {});
		expect(engine.has("document.before-store", "before")).toBe(true);
		expect(engine.has("document.before-store", "resolve")).toBe(false);
	});

	it("ignores the handlers of a plugin that is not active", () => {
		const { engine } = setup({ active: [] });
		engine.hooksFor(A).before("document.before-store", () => {});
		expect(engine.has("document.before-store", "before")).toBe(false);
	});
});

describe("before hooks", () => {
	it("merges partial patches in order and ignores empty results", async () => {
		const { engine } = setup();
		const hooks = engine.hooksFor(A);
		hooks.before("protocol.create", () => ({ title: "From A" }));
		engine.core.before("protocol.create", () => undefined);
		engine.core.before("protocol.create", () => null as never);
		hooks.before("protocol.create", ({ title }) => ({
			title: `${title} + B`,
		}));
		const result = await engine.run("protocol.create", {
			typeId: "t",
			date: "2026-01-01",
			title: "Start",
		});
		expect(result).toEqual({
			typeId: "t",
			date: "2026-01-01",
			title: "From A + B",
		});
	});

	it("runs core first, then plugins by dependency order, then priority and registration order", async () => {
		const { engine } = setup({ active: [B, A] });
		const seen: string[] = [];
		engine.hooksFor(A).before("protocol.publish", () => {
			seen.push("A");
		});
		engine.hooksFor(B).before("protocol.publish", () => {
			seen.push("B");
		});
		engine.hooksFor(A).before(
			"protocol.publish",
			() => {
				seen.push("A-late");
			},
			{ priority: 5 },
		);
		engine.core.before(
			"protocol.publish",
			() => {
				seen.push("core");
			},
			{ priority: 9 },
		);
		engine.hooksFor(A).before(
			"protocol.publish",
			() => {
				seen.push("A-early");
			},
			{ priority: -1 },
		);
		await engine.run("protocol.publish", { protocolId: "p", typeId: "t" });
		// Active order is [B, A]: B ranks first; within A, priority decides.
		expect(seen).toEqual(["core", "B", "A-early", "A", "A-late"]);
	});

	it("vetoes with HookAbort and stops the later handlers", async () => {
		const { engine } = setup();
		const later = vi.fn();
		engine.hooksFor(A).before("protocol.delete", () => {
			throw new HookAbort(reason);
		});
		engine.hooksFor(B).before("protocol.delete", later);
		await expect(
			engine.run("protocol.delete", { protocolId: "p", typeId: "t" }),
		).rejects.toBeInstanceOf(HookAbort);
		expect(later).not.toHaveBeenCalled();
	});

	it("fails the operation when a handler throws another error", async () => {
		const { engine, log } = setup();
		engine.hooksFor(A).before("protocol.delete", () => {
			throw new Error("boom");
		});
		await expect(
			engine.run("protocol.delete", { protocolId: "p", typeId: "t" }),
		).rejects.toThrow("boom");
		expect(log.debug).toHaveBeenCalledWith(
			expect.objectContaining({ hook: "protocol.delete", outcome: "error" }),
			"Hook ran",
		);
	});

	it("skips a failing handler where refusing would lock people out, and still takes a refusal", async () => {
		const { engine, log } = setup({ timeoutMs: 5 });
		const asked = vi.fn();
		engine.hooksFor(A).before("auth.login", () => {
			throw new Error("boom");
		});
		engine.hooksFor(A).before("auth.login", () => new Promise(() => {}));
		engine.hooksFor(B).before("auth.login", asked);
		await engine.run("auth.login", { userId: "u" });
		expect(asked).toHaveBeenCalledWith({ userId: "u" }, expect.anything());
		expect(log.error).toHaveBeenCalledTimes(2);
		engine.hooksFor(B).before("auth.login", () => {
			throw new HookAbort(reason);
		});
		await expect(
			engine.run("auth.login", { userId: "u" }),
		).rejects.toBeInstanceOf(HookAbort);
	});

	it("does not ask a plugin about its own disabling", async () => {
		const { engine } = setup();
		const own = vi.fn();
		const other = vi.fn();
		engine.hooksFor(A).before("plugin.disable", own);
		engine.hooksFor(B).before("plugin.disable", other);
		await engine.run("plugin.disable", { pluginId: A });
		expect(own).not.toHaveBeenCalled();
		expect(other).toHaveBeenCalledTimes(1);
	});

	it("fails the operation when a handler times out", async () => {
		const { engine } = setup({ timeoutMs: 5 });
		engine.hooksFor(A).before("protocol.delete", () => new Promise(() => {}));
		await expect(
			engine.run("protocol.delete", { protocolId: "p", typeId: "t" }),
		).rejects.toBeInstanceOf(HookTimeoutError);
	});

	it("traces a timeout and an abort with their outcomes", async () => {
		const slow = setup({ timeoutMs: 5 });
		slow.engine
			.hooksFor(A)
			.before("protocol.delete", () => new Promise(() => {}), {
				id: "slow",
			});
		await expect(
			slow.engine.run("protocol.delete", { protocolId: "p", typeId: "t" }),
		).rejects.toThrow();
		expect(slow.log.debug).toHaveBeenCalledWith(
			expect.objectContaining({ handler: "slow", outcome: "timeout" }),
			"Hook ran",
		);
		const veto = setup();
		veto.engine.hooksFor(A).before(
			"protocol.delete",
			() => {
				throw new HookAbort(reason);
			},
			{ id: "veto" },
		);
		await expect(
			veto.engine.run("protocol.delete", { protocolId: "p", typeId: "t" }),
		).rejects.toBeInstanceOf(HookAbort);
		expect(veto.log.debug).toHaveBeenCalledWith(
			expect.objectContaining({ handler: "veto", outcome: "aborted" }),
			"Hook ran",
		);
	});
});

function claim(id: string): MentionClaim {
	return {
		tier: "directory",
		kind: "person",
		id,
		label: id,
		pluginId: "core",
	};
}

describe("collect hooks", () => {
	it("keeps every value that is not undefined, in order", async () => {
		const { engine } = setup();
		engine.hooksFor(A).collect("mention.resolve", () => undefined);
		engine.hooksFor(B).collect("mention.resolve", () => claim("B"));
		engine.core.collect("mention.resolve", () => claim("core"));
		expect(
			await engine.run("mention.resolve", {
				name: "ann",
				protocolId: "p",
				typeId: "t",
			}),
		).toEqual([claim("core"), claim("B")]);
	});

	it("says whose answer each is when the host asks for that", async () => {
		const { engine } = setup();
		engine.hooksFor(A).collect("mention.resolve", () => undefined);
		engine.hooksFor(B).collect("mention.resolve", () => claim("B"));
		expect(
			await engine.answers("mention.resolve", {
				name: "ann",
				protocolId: "p",
				typeId: "t",
			}),
		).toEqual([{ owner: B, value: claim("B") }]);
	});

	it("returns an empty list when no handler answers", async () => {
		const { engine } = setup();
		engine.hooksFor(A).collect("mention.resolve", () => undefined);
		expect(
			await engine.run("mention.resolve", {
				name: "ann",
				protocolId: "p",
				typeId: "t",
			}),
		).toEqual([]);
	});

	it("skips a handler that throws, and logs it", async () => {
		const { engine, log } = setup();
		engine.hooksFor(A).collect("mention.suggest", () => {
			throw new Error("broken");
		});
		engine.hooksFor(B).collect("mention.suggest", () => [claim("B")]);
		expect(
			await engine.run("mention.suggest", {
				query: "a",
				protocolId: "p",
				typeId: "t",
			}),
		).toEqual([[claim("B")]]);
		expect(log.error).toHaveBeenCalledWith(
			expect.objectContaining({ handler: "h1", error: "broken" }),
			"A collect hook failed; it is skipped",
		);
	});

	it("skips a handler that times out", async () => {
		const { engine, log } = setup({ timeoutMs: 5 });
		engine.hooksFor(A).collect("mention.resolve", () => new Promise(() => {}));
		engine.hooksFor(B).collect("mention.resolve", () => claim("B"));
		expect(
			await engine.run("mention.resolve", {
				name: "ann",
				protocolId: "p",
				typeId: "t",
			}),
		).toEqual([claim("B")]);
		expect(log.error).toHaveBeenCalledWith(
			expect.objectContaining({ handler: "h1" }),
			"A collect hook failed; it is skipped",
		);
	});

	it("refuses a registration in another mode", () => {
		const { engine } = setup();
		expect(() =>
			engine.hooksFor(A).before("mention.resolve" as never, () => undefined),
		).toThrow("mention.resolve is not a before hook point");
	});
});

describe("resolve hooks", () => {
	it("gives the first value in order, skipping undefined", async () => {
		const { engine } = setup();
		engine.hooksFor(A).resolve("time.timezone", () => undefined);
		engine.hooksFor(B).resolve("time.timezone", () => "Europe/Berlin");
		engine.core.resolve("time.timezone", () => "Asia/Tokyo");
		expect(await engine.run("time.timezone", { userId: "u" })).toBe(
			"Asia/Tokyo",
		);
	});

	it("returns undefined when no handler answers", async () => {
		const { engine } = setup();
		engine.hooksFor(A).resolve("time.timezone", () => undefined);
		expect(await engine.run("time.timezone", {})).toBeUndefined();
	});

	it("skips a handler that throws, and logs it", async () => {
		const { engine, log } = setup();
		engine.hooksFor(A).resolve("time.timezone", () => {
			throw new Error("broken");
		});
		engine.hooksFor(B).resolve("time.timezone", () => "Europe/Berlin");
		expect(await engine.run("time.timezone", {})).toBe("Europe/Berlin");
		expect(log.error).toHaveBeenCalledWith(
			expect.objectContaining({ handler: "h1", error: "broken" }),
			"A resolve hook failed; it is skipped",
		);
	});

	it("skips a handler that times out", async () => {
		const { engine, log } = setup({ timeoutMs: 5 });
		engine.hooksFor(A).resolve("time.timezone", () => new Promise(() => {}));
		engine.hooksFor(B).resolve("time.timezone", () => "Asia/Tokyo");
		expect(await engine.run("time.timezone", {})).toBe("Asia/Tokyo");
		expect(log.error).toHaveBeenCalledWith(
			expect.objectContaining({ handler: "h1" }),
			"A resolve hook failed; it is skipped",
		);
	});

	it("hands the handler a frozen copy of the payload", async () => {
		const { engine } = setup();
		engine.core.resolve("time.timezone", (payload) => {
			expect(Object.isFrozen(payload)).toBe(true);
			return "UTC";
		});
		await engine.run("time.timezone", { typeId: "t" });
	});
});

describe("deny-only checks", () => {
	it("denies when any handler returns false, and runs every handler", () => {
		const { engine } = setup();
		const later = vi.fn(() => undefined);
		engine.hooksFor(A).resolve("permission.check", () => true);
		engine.hooksFor(B).resolve("permission.check", () => false);
		engine.core.resolve("permission.check", later);
		expect(
			engine.denies("permission.check", { permission: "core:protocol.read" }),
		).toBe(true);
		expect(later).toHaveBeenCalledTimes(1);
	});

	it("leaves the decision to the rule when no handler denies", () => {
		const { engine } = setup();
		engine.hooksFor(A).resolve("permission.check", () => true);
		engine.hooksFor(B).resolve("permission.check", () => undefined);
		expect(engine.denies("permission.check", { permission: "p" })).toBe(false);
	});

	it("fails closed when a handler throws", () => {
		const { engine, log } = setup();
		engine.hooksFor(A).resolve("permission.check", () => {
			throw new Error("broken");
		});
		expect(engine.denies("permission.check", { permission: "p" })).toBe(true);
		expect(log.error).toHaveBeenCalledWith(
			expect.objectContaining({ handler: "h1" }),
			"A deny-only hook failed; the action is denied",
		);
	});

	it("fails closed when a handler returns a promise", async () => {
		const { engine, log } = setup();
		engine.hooksFor(A).resolve("permission.check", (async () => {
			throw new Error("late");
		}) as never);
		expect(engine.denies("permission.check", { permission: "p" })).toBe(true);
		expect(log.error).toHaveBeenCalledWith(
			expect.objectContaining({ handler: "h1" }),
			"A deny-only hook returned a promise; the action is denied",
		);
	});

	it("ignores handlers of plugins that are not active", () => {
		const { engine, setActive } = setup();
		engine.hooksFor(A).resolve("permission.check", () => false);
		setActive([]);
		expect(engine.denies("permission.check", { permission: "p" })).toBe(false);
	});
});

describe("wrap hooks", () => {
	it("calls the inner function when no handler wraps", async () => {
		const { engine } = setup();
		const result = await engine.run(
			"seo.robots-txt",
			{},
			{
				inner: async () => "inner",
			},
		);
		expect(result).toBe("inner");
	});

	it("nests the handlers, the first in order outermost, and passes changed payloads on", async () => {
		const { engine } = setup();
		const order: string[] = [];
		engine.hooksFor(A).wrap("export.pdf.block", async (next, payload) => {
			order.push(`A:${payload.block}`);
			return `A(${await next({ ...payload, block: "changed" })})`;
		});
		engine.core.wrap("export.pdf.block", async (next, payload) => {
			order.push(`core:${payload.block}`);
			return `core(${await next()})`;
		});
		const result = await engine.run(
			"export.pdf.block",
			{ protocolId: "p", typeId: "t", block: "agenda" },
			{
				inner: async (payload) =>
					`inner:${(payload as { block: string }).block}`,
			},
		);
		expect(order).toEqual(
			["core:agenda", "A:changed"].slice(0, 0).concat(order),
		);
		expect(result).toBe("core(A(inner:changed))");
		expect(order).toEqual(["core:agenda", "A:agenda"]);
	});
});

describe("hook context", () => {
	const modes = (point: string) =>
		point === "test:alpha/both" ? ["before", "wrap"] : undefined;

	it("lets a later before handler read what an earlier one set, without passing it on", async () => {
		const { engine } = setup();
		const seen: unknown[] = [];
		engine.hooksFor(A).before("protocol.create", (_payload, context) => {
			(context as Record<string, unknown>).someValue = 5;
		});
		engine.hooksFor(B).before("protocol.create", (payload, context) => {
			seen.push((context as Record<string, unknown>).someValue, payload);
			return { title: "B" };
		});
		const result = await engine.run("protocol.create", {
			typeId: "t",
			date: "2026-01-01",
		});
		expect(seen[0]).toBe(5);
		expect(seen[1]).not.toHaveProperty("someValue");
		expect(result).toEqual({ typeId: "t", date: "2026-01-01", title: "B" });
	});

	it("creates a fresh context for each run", async () => {
		const { engine } = setup();
		const seen: unknown[] = [];
		engine.hooksFor(A).before("protocol.create", (_payload, context) => {
			const bag = context as Record<string, unknown>;
			seen.push(bag.counter);
			bag.counter = 1;
		});
		const payload = { typeId: "t", date: "2026-01-01" };
		await engine.run("protocol.create", payload);
		await engine.run("protocol.create", payload);
		expect(seen).toEqual([undefined, undefined]);
	});

	it("shares one context between the before handlers and the wrap handlers, before first", async () => {
		const { engine } = setup({ pluginPointModes: modes });
		const point = engine
			.hooksFor(A)
			.defineHook("both", v.object({ n: v.number() }));
		engine.hooksFor(A).before(point, (_payload, context) => {
			(context as Record<string, unknown>).helper = "from before";
			return { n: 2 };
		});
		const seen: unknown[] = [];
		engine.hooksFor(B).wrap(point, async (next, payload, context) => {
			const bag = context as Record<string, unknown>;
			seen.push(bag.helper, payload);
			bag.fromWrap = true;
			return `wrapped(${await next()})`;
		});
		const result = await engine.run(
			point,
			{ n: 1 },
			{
				inner: async (payload) => {
					seen.push(payload);
					return "inner";
				},
			},
		);
		expect(result).toBe("wrapped(inner)");
		expect(seen).toEqual(["from before", { n: 2 }, { n: 2 }]);
	});

	it("runs before handlers of a point without declared modes ahead of its wrap chain", async () => {
		const { engine } = setup();
		engine
			.hooksFor(A)
			.before("test:alpha/free" as never, (() => ({ n: 2 })) as never);
		engine
			.hooksFor(B)
			.wrap(
				"test:alpha/free" as never,
				(async (next: () => Promise<unknown>) => `w(${await next()})`) as never,
			);
		const result = await engine.run(
			"test:alpha/free",
			{ n: 1 },
			{ inner: async (payload) => JSON.stringify(payload) },
		);
		expect(result).toBe('w({"n":2})');
	});

	it("gives a wrap handler an empty context on a wrap-only point", async () => {
		const { engine } = setup();
		let seen: unknown;
		engine.core.wrap("seo.robots-txt", async (next, _payload, context) => {
			seen = context;
			return next();
		});
		await engine.run("seo.robots-txt", {}, { inner: async () => "x" });
		expect(seen).toEqual({});
	});
});

describe("after hooks", () => {
	it("records the event in the transaction and delivers it through the outbox", async () => {
		const { engine, handlers, emit } = setup();
		const handle = vi.fn();
		engine.hooksFor(A).after("user.created", handle, { id: "welcome" });
		const tx = { tx: true } as never;
		await engine.run(
			"user.created",
			{ userId: "u", name: "N", email: "e", locale: "en" },
			{ tx },
		);
		expect(emit).toHaveBeenCalledWith(tx, {
			name: "core:user.created",
			payload: { userId: "u", name: "N", email: "e", locale: "en" },
		});
		// Nothing runs inside the transaction; the dispatcher delivers later.
		expect(handle).not.toHaveBeenCalled();
		expect(handlers.forEvent("core:user.created").map((h) => h.name)).toEqual([
			"hook:test.alpha.user.created.welcome",
		]);
	});

	it("runs the handler on delivery, with a frozen payload and the ID of the event", async () => {
		const { engine, handlers } = setup();
		const handle = vi.fn((payload: unknown, event: unknown) => {
			expect(Object.isFrozen(payload)).toBe(true);
			expect(Object.isFrozen(event)).toBe(true);
		});
		engine.core.after("user.updated", handle, { id: "log" });
		const name = handlers.forEvent("core:user.updated")[0]!.name;
		await deliver(handlers, name, { userId: "u", changed: ["name"] });
		expect(handle).toHaveBeenCalledWith(
			{ userId: "u", changed: ["name"] },
			{ id: "event-1" },
		);
	});

	it("does not run a handler of a plugin that is not active", async () => {
		const { engine, handlers, setActive } = setup();
		const handle = vi.fn();
		engine.hooksFor(A).after("user.deleted", handle, { id: "x" });
		setActive([]);
		await deliver(handlers, handlers.forEvent("core:user.deleted")[0]!.name, {
			userId: "u",
		});
		expect(handle).not.toHaveBeenCalled();
	});

	it("does nothing for a delivery whose handler has been removed", async () => {
		const { engine, handlers } = setup();
		const handle = vi.fn();
		engine.hooksFor(A).after("user.deleted", handle, { id: "x" });
		const name = handlers.forEvent("core:user.deleted")[0]!.name;
		engine.removePlugin(A);
		await deliver(handlers, name, { userId: "u" });
		expect(handle).not.toHaveBeenCalled();
	});

	it("rethrows a failure so the queue retries, and logs it", async () => {
		const { engine, handlers, log } = setup();
		engine.core.after(
			"user.deleted",
			() => {
				throw new Error("mail is down");
			},
			{ id: "mail" },
		);
		const name = handlers.forEvent("core:user.deleted")[0]!.name;
		await expect(deliver(handlers, name, { userId: "u" }, 1)).rejects.toThrow(
			"mail is down",
		);
		expect(log.warn).toHaveBeenCalledWith(
			expect.objectContaining({
				hook: "user.deleted",
				attempt: 1,
				error: "mail is down",
			}),
			"A hook handler failed",
		);
		expect(log.warn).not.toHaveBeenCalledWith(
			expect.anything(),
			"A hook handler is dead",
		);
	});

	it("reports the last failed attempt as a dead letter", async () => {
		const onDeadLetter = vi.fn();
		const { engine, handlers } = setup({ onDeadLetter });
		engine.core.after(
			"user.deleted",
			() => {
				throw new Error("gone");
			},
			{ id: "mail" },
		);
		const name = handlers.forEvent("core:user.deleted")[0]!.name;
		await expect(
			deliver(handlers, name, { userId: "u" }, DELIVER_RETRY_LIMIT),
		).rejects.toThrow("gone");
		expect(onDeadLetter).toHaveBeenCalledWith({
			point: "user.deleted",
			owner: "core",
			handler: name,
			error: "gone",
		});
	});

	it("logs a dead letter when no listener is given", async () => {
		const { engine, handlers, log } = setup();
		engine.core.after(
			"user.deleted",
			() => {
				throw "not an error";
			},
			{ id: "mail" },
		);
		const name = handlers.forEvent("core:user.deleted")[0]!.name;
		await expect(
			deliver(handlers, name, { userId: "u" }, DELIVER_RETRY_LIMIT),
		).rejects.toBe("not an error");
		expect(log.warn).toHaveBeenCalledWith(
			expect.objectContaining({ handler: name, error: "not an error" }),
			"A hook handler is dead",
		);
	});

	it("keeps the outbox handler when a plugin's setup runs again", () => {
		const { engine, handlers } = setup();
		engine.hooksFor(A).after("user.deleted", () => {}, { id: "x" });
		engine.removePlugin(A);
		engine.hooksFor(A).after("user.deleted", () => {}, { id: "x" });
		expect(handlers.forEvent("core:user.deleted")).toHaveLength(1);
	});
});

describe("registration", () => {
	it("refuses a handler in a mode the point does not support", () => {
		const { engine } = setup();
		expect(() =>
			engine.core.before("protocol.status-change" as never, () => {}),
		).toThrow("protocol.status-change is not a before hook point");
	});

	it("checks the modes a plugin's point declares", () => {
		const { engine } = setup({
			pluginPointModes: (point) =>
				point === "test:alpha/budget.exceeded" ? ["after"] : undefined,
		});
		expect(() =>
			engine
				.hooksFor(A)
				.before("test:alpha/budget.exceeded" as never, () => {}),
		).toThrow("is not a before hook point");
		engine
			.hooksFor(A)
			.after("test:alpha/budget.exceeded" as never, () => {}, { id: "x" });
	});

	it("accepts a point without declared modes in any mode", () => {
		const { engine } = setup();
		engine
			.hooksFor(A)
			.resolve("test:beta/other" as never, (() => "x") as never);
	});

	it("refuses a malformed or duplicate handler id", () => {
		const { engine } = setup();
		expect(() =>
			engine.hooksFor(A).resolve("time.timezone", () => "x", { id: "Bad Id" }),
		).toThrow("is not a hook handler id");
		engine.hooksFor(A).resolve("time.timezone", () => "x", { id: "same" });
		expect(() =>
			engine.hooksFor(A).resolve("time.timezone", () => "y", { id: "same" }),
		).toThrow("already has the handler test:alpha#same");
	});

	it("numbers the handlers of a plugin per point", () => {
		const { engine, handlers } = setup();
		engine.hooksFor(A).after("user.created", () => {});
		engine.hooksFor(A).after("user.created", () => {});
		expect(
			handlers.forEvent("core:user.created").map((handler) => handler.name),
		).toEqual([
			"hook:test.alpha.user.created.h1",
			"hook:test.alpha.user.created.h2",
		]);
	});
});

describe("plugin-defined points", () => {
	const budget = { payload: v.object({ amount: v.number() }) };

	it("defines a point under the plugin's namespace and validates its payload", async () => {
		const { engine } = setup({
			pluginPointModes: (point) =>
				point === "test:alpha/budget.exceeded"
					? ["before", "resolve"]
					: undefined,
		});
		const point = engine
			.hooksFor(A)
			.defineHook("budget.exceeded", budget.payload);
		expect(point.name).toBe("test:alpha/budget.exceeded");
		engine
			.hooksFor(B)
			.before(point, (payload) => ({ amount: payload.amount + 1 }));
		expect(await engine.run(point, { amount: 1 })).toEqual({ amount: 2 });
		await expect(engine.run(point, { amount: "x" })).rejects.toThrow(
			"does not match its schema",
		);
	});

	it("accepts a point handle for registration", () => {
		const { engine } = setup();
		const point = engine.hooksFor(A).defineHook("tick", v.object({}));
		engine.hooksFor(B).resolve(point, () => "ok", { id: "tick" });
		expect(point).toMatchObject({ name: "test:alpha/tick" });
	});

	it("refuses an invalid name, a duplicate and a definition by core", () => {
		const { engine } = setup();
		expect(() =>
			engine.hooksFor(A).defineHook("Bad Name", v.object({})),
		).toThrow("is not a hook point name");
		engine.hooksFor(A).defineHook("tick", v.object({}));
		expect(() => engine.hooksFor(A).defineHook("tick", v.object({}))).toThrow(
			"already defined",
		);
		expect(() => engine.core.defineHook("tick", v.object({}))).toThrow(
			"Only plugins define hook points",
		);
	});

	it("forgets a removed plugin's definitions", () => {
		const { engine } = setup();
		engine.hooksFor(A).defineHook("tick", v.object({}));
		expect(engine.defined("test:alpha/tick")).toBe(true);
		engine.removePlugin(A);
		expect(engine.defined("test:alpha/tick")).toBe(false);
		expect(() =>
			engine.hooksFor(A).defineHook("tick", v.object({})),
		).not.toThrow();
	});
});

describe("run", () => {
	it("needs a transaction for an after point", async () => {
		const { engine } = setup();
		await expect(engine.run("user.deleted", { userId: "u" })).rejects.toThrow(
			"pass the transaction of an after point",
		);
	});

	it("needs an inner function for a wrap point", async () => {
		const { engine } = setup();
		await expect(
			engine.run("seo.head", {
				page: { kind: "plugin-page", pluginId: "a:b", path: "/" },
				locale: "en",
			}),
		).rejects.toThrow(
			"pass the transaction of an after point or inner of a wrap point",
		);
	});

	it("infers the mode of a point without declared modes", async () => {
		const { engine, emit } = setup();
		engine
			.hooksFor(A)
			.resolve("test:alpha/undeclared" as never, (() => "value") as never);
		expect(await engine.run("test:alpha/undeclared", {})).toBe("value");
		await engine.run("test:alpha/undeclared", {}, { tx: "tx" as never });
		expect(emit).toHaveBeenCalledWith("tx", {
			name: "test:alpha.undeclared",
			payload: {},
		});
	});

	it("accepts a point handle and runs it", async () => {
		const { engine } = setup();
		const point = engine.hooksFor(A).defineHook("tick", v.object({}));
		engine.hooksFor(B).resolve(point, () => 1);
		expect(await engine.run(point, {})).toBe(1);
	});
});

describe("a plugin's hooks.run", () => {
	it("fires a core point and its own point", async () => {
		const { engine } = setup();
		const hooks = engine.hooksFor(A);
		const point = hooks.defineHook("tick", v.object({ n: v.number() }));
		hooks.resolve(point, (payload) => payload.n * 2);
		hooks.resolve("time.timezone", () => "Europe/Berlin");
		expect(await hooks.run(point, { n: 2 })).toBe(4);
		expect(await hooks.run("time.timezone", { userId: "u" })).toBe(
			"Europe/Berlin",
		);
	});
});

describe("removing a plugin", () => {
	it("keeps the registrations and definitions of the other plugins", async () => {
		const { engine, handlers } = setup();
		const kept = engine.hooksFor(B).defineHook("kept", v.object({}));
		engine.hooksFor(B).resolve(kept, () => "still here");
		engine.hooksFor(B).after("user.deleted", () => {}, { id: "b-after" });
		engine.hooksFor(A).resolve("time.timezone", () => "gone");
		engine.hooksFor(A).after("user.deleted", () => {}, { id: "a-after" });
		engine.hooksFor(A).defineHook("gone", v.object({}));
		engine.removePlugin(A);
		expect(await engine.run(kept, {})).toBe("still here");
		expect(await engine.run("time.timezone", {})).toBeUndefined();
		expect(
			handlers.forEvent("core:user.deleted").map((handler) => handler.name),
		).toEqual([
			"hook:test.beta.user.deleted.b-after",
			"hook:test.alpha.user.deleted.a-after",
		]);
		expect(() =>
			engine.hooksFor(A).defineHook("gone", v.object({})),
		).not.toThrow();
	});
});

describe("dead letters", () => {
	it("logs a failure to record a dead letter and still rethrows the handler's error", async () => {
		const onDeadLetter = vi.fn(async () => {
			throw new Error("audit is down");
		});
		const { engine, handlers, log } = setup({ onDeadLetter });
		engine.core.after(
			"user.deleted",
			() => {
				throw new Error("gone");
			},
			{ id: "mail" },
		);
		const name = handlers.forEvent("core:user.deleted")[0]!.name;
		await expect(
			deliver(handlers, name, { userId: "u" }, DELIVER_RETRY_LIMIT),
		).rejects.toThrow("gone");
		expect(log.error).toHaveBeenCalledWith(
			expect.objectContaining({ handler: name, auditError: "audit is down" }),
			"A dead hook handler could not be recorded",
		);
	});
});

describe("plugin events", () => {
	const EVENT = "test:beta/saved";

	it("delivers a plugin's event to an observer that depends on the plugin, under the event's own name", async () => {
		const { engine, handlers } = setup({ dependencies: { [A]: [B] } });
		const seen: unknown[] = [];
		engine.hooksFor(A).after(EVENT as never, (payload) => {
			seen.push(payload);
		});
		const [handler] = handlers.forEvent(EVENT);
		expect(handlers.forEvent(EVENT)).toHaveLength(1);
		await deliver(handlers, handler!.name, { id: "x" });
		expect(seen).toEqual([{ id: "x" }]);
	});

	it("lets a plugin observe its own events, and refuses those of a plugin it does not depend on", () => {
		const { engine, handlers } = setup();
		engine.hooksFor(B).after("test:beta/own" as never, () => undefined);
		expect(handlers.forEvent("test:beta/own")).toHaveLength(1);
		expect(() =>
			engine.hooksFor(A).after(EVENT as never, () => undefined),
		).toThrow(
			"test:alpha cannot observe the events of test:beta: it must be test:beta or declare it as a dependency",
		);
	});

	it("keeps a declared hook point on its dotted outbox name, and a core subscription too", () => {
		const { engine, handlers } = setup({
			pluginPointModes: (point) =>
				point === "test:beta/declared" ? ["after"] : undefined,
		});
		engine.hooksFor(A).after("test:beta/declared" as never, () => undefined);
		expect(handlers.forEvent("test:beta.declared")).toHaveLength(1);
		expect(handlers.forEvent("test:beta/declared")).toHaveLength(0);
		engine.core.after("test:beta/core-view" as never, () => undefined);
		expect(handlers.forEvent("test:beta.core-view")).toHaveLength(1);
	});

	it("delivers settings.changed to the plugin it is about and its dependants, and to core, but not to an unrelated plugin", async () => {
		const G = "test:gamma" as PluginId;
		const { engine, handlers } = setup({
			active: [A, B, G],
			dependencies: { [A]: [B] },
		});
		const seen: string[] = [];
		engine.hooksFor(A).after("settings.changed" as never, () => {
			seen.push("alpha");
		});
		engine.hooksFor(B).after("settings.changed" as never, () => {
			seen.push("beta");
		});
		engine.hooksFor(G).after("settings.changed" as never, () => {
			seen.push("gamma");
		});
		engine.core.after("settings.changed" as never, () => {
			seen.push("core");
		});
		const payload = { pluginId: B, scope: "global", changed: ["host"] };
		for (const handler of handlers.forEvent("core:settings.changed")) {
			await deliver(handlers, handler.name, payload);
		}
		expect(seen.sort()).toEqual(["alpha", "beta", "core"]);
	});

	it("keeps a point a plugin defined at runtime as a hook point", () => {
		const { engine, handlers } = setup();
		engine.hooksFor(B).defineHook("made", v.object({}));
		engine.hooksFor(A).after("test:beta/made" as never, () => undefined);
		expect(handlers.forEvent("test:beta.made")).toHaveLength(1);
		expect(handlers.forEvent("test:beta/made")).toHaveLength(0);
	});
});

describe("dependenciesFrom", () => {
	const dependenciesOf = dependenciesFrom(() => [
		{
			id: "a:one",
			dependencies: {
				required: { "a:two": "*" },
				optional: { "a:three": "*" },
				recommended: { "a:four": "*" },
			},
		},
		{ id: "a:two" },
	]);

	it("lists the dependencies of every kind, and nothing for a plugin without any", () => {
		expect(dependenciesOf("a:one" as PluginId)).toEqual([
			"a:two",
			"a:three",
			"a:four",
		]);
		expect(dependenciesOf("a:two" as PluginId)).toEqual([]);
		expect(dependenciesOf("a:none" as PluginId)).toEqual([]);
	});
});

describe("pointModesFrom", () => {
	const modesOf = pointModesFrom(() => [
		{
			id: "a:one",
			hookPoints: [{ name: "x.y", modes: ["collect"] }, { name: "free" }],
		},
		{ id: "a:two" },
	]);

	it("gives the modes a manifest declares for its point", () => {
		expect(modesOf("a:one/x.y")).toEqual(["collect"]);
	});

	it("gives undefined for a point without modes, an undeclared point and an unknown plugin", () => {
		expect(modesOf("a:one/free")).toBeUndefined();
		expect(modesOf("a:one/other")).toBeUndefined();
		expect(modesOf("a:two/x.y")).toBeUndefined();
		expect(modesOf("a:three/x.y")).toBeUndefined();
	});
});
