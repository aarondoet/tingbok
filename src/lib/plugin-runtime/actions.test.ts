import {
	AccessDenied,
	ActionAbort,
	type PluginDb,
	type PluginId,
} from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import type { Policy } from "../server/permissions/policy.ts";
import type {
	Actor,
	ProtocolRef,
	TypeRef,
} from "../server/permissions/types.ts";
import {
	actionActorOf,
	callAction,
	type PluginTransaction,
} from "./actions.ts";
import { createRegistrations } from "@tingbok/plugin-sdk/runtime/server";
import { acting } from "./acting.ts";

useLocale("en");

const TODOS = "builtin:todos" as PluginId;
const USER: Actor = { kind: "user", id: "u1", groups: new Set(["staff"]) };
const PROTOCOL: ProtocolRef = {
	kind: "protocol",
	id: "known",
	typeId: "board",
	published: false,
};
const TYPE: TypeRef = { kind: "type", id: "board" };

/** Runs the function with a stand-in for the plugin's transaction. */
function runTransaction<T>(
	_plugin: PluginId,
	fn: (tx: PluginDb) => Promise<T>,
): Promise<T> {
	return fn("TX" as never);
}

/**
 * A plugin with one action, `echo`. `scope` makes it resource-scoped: a protocol named by its `id`
 * input, or a meeting type named by it.
 */
function fixture(
	options: {
		allowed?: boolean;
		output?: v.GenericSchema;
		scope?: "protocol" | "type";
		/** Replaces the handler, e.g. to refuse. */
		handler?: (input: { id?: string }) => unknown;
	} = {},
) {
	const registrations = createRegistrations({
		isActive: (plugin) => plugin === TODOS,
		recordEvent: async () => undefined,
		signalLive: async () => undefined,
		subscribeEvent: vi.fn(),
		asSystem: (fn) => fn(),
		enqueue: vi.fn(async () => null),
		cancelQueued: vi.fn(async () => 0),
	});
	const handler = vi.fn(
		options.handler ??
			(async (input: { id?: string }) => ({
				echo: input.id ?? "",
			})),
	);
	const scoped = options.scope !== undefined;
	registrations.registrar(TODOS).actions.define("echo", {
		input: v.object({
			id: scoped ? v.optional(v.string()) : v.string(),
		}),
		output: options.output,
		permission: "builtin:todos.read" as never,
		...(options.scope === "protocol" ? { protocol: "id" } : {}),
		...(options.scope === "type" ? { meetingType: "id" } : {}),
		handler,
	} as never);
	const transact = vi.fn(runTransaction);
	const policy = {
		can: vi.fn(() => options.allowed ?? true),
	} as unknown as Policy;
	const protocolRef = vi.fn(async (id: string) =>
		id === PROTOCOL.id ? PROTOCOL : undefined,
	);
	const meetingTypeRef = vi.fn(async (id: string) =>
		id === TYPE.id ? TYPE : undefined,
	);
	const run = (
		input: unknown,
		actor: Actor = USER,
		plugin = TODOS,
		name = "echo",
	) =>
		callAction({
			registrations,
			// The spy keeps the generic's calls; it is the same function as a PluginTransaction.
			transact: transact as unknown as PluginTransaction,
			plugin,
			name,
			input,
			actor,
			policy,
			protocolRef,
			meetingTypeRef,
		});
	return { handler, transact, policy, protocolRef, meetingTypeRef, run };
}

describe("calling an action", () => {
	it("validates the input, checks the permission and runs the handler in the plugin's transaction", async () => {
		const { handler, transact, policy, run } = fixture();
		await expect(run({ id: "a" })).resolves.toEqual({ echo: "a" });
		expect(policy.can).toHaveBeenCalledWith(
			USER,
			"builtin:todos.read",
			undefined,
		);
		expect(transact).toHaveBeenCalledWith(TODOS, expect.any(Function));
		expect(handler).toHaveBeenCalledWith(
			{ id: "a" },
			{ db: "TX", actor: { kind: "user", id: "u1" } },
		);
	});

	it("runs the handler and its transaction for the caller, with the caller's groups", async () => {
		const seen: unknown[] = [];
		const { transact, run } = fixture({
			handler: () => void seen.push(acting.current()),
		});
		transact.mockImplementationOnce(async (plugin, fn) => {
			seen.push(acting.current());
			return runTransaction(plugin, fn);
		});
		await run({ id: "a" });
		expect(seen).toEqual([USER, USER]);
		expect(acting.current()).toEqual({ kind: "system" });
	});

	it("refuses an unknown or inactive action as invalid input, before anything runs", async () => {
		const { handler, transact, run } = fixture();
		await expect(
			run({ id: "a" }, USER, TODOS, "missing"),
		).rejects.toMatchObject({
			status: 400,
			body: { code: "invalid-input" },
		});
		await expect(
			run({ id: "a" }, USER, "builtin:other" as PluginId),
		).rejects.toMatchObject({
			status: 400,
		});
		expect(handler).not.toHaveBeenCalled();
		expect(transact).not.toHaveBeenCalled();
	});

	it("refuses input that breaks the action's schema before checking the permission", async () => {
		const { handler, policy, run } = fixture();
		await expect(run({ id: 7 })).rejects.toMatchObject({
			status: 400,
			body: { code: "invalid-input" },
		});
		expect(policy.can).not.toHaveBeenCalled();
		expect(handler).not.toHaveBeenCalled();
	});

	it("answers 401 to an anonymous caller and 403 to a signed-in one without the permission", async () => {
		const denied = fixture({ allowed: false });
		await expect(
			denied.run({ id: "a" }, { kind: "anonymous" }),
		).rejects.toMatchObject({
			status: 401,
		});
		await expect(denied.run({ id: "a" })).rejects.toMatchObject({
			status: 403,
		});
		expect(denied.transact).not.toHaveBeenCalled();
	});

	it("answers a refusal with its reason as the typed error action-refused", async () => {
		// The reason is a message function, as the generated messages are.
		const reason = Object.assign(() => "The calendar is full.", {
			key: "error_calendar_full",
		}) as never;
		const { run } = fixture({
			handler: () => {
				throw new ActionAbort(reason);
			},
		});
		await expect(run({ id: "a" })).rejects.toMatchObject({
			status: 409,
			body: { code: "action-refused", message: "The calendar is full." },
		});
	});

	it("answers a handler that may not do something for its caller as a missing permission", async () => {
		const { run } = fixture({
			handler: () => {
				throw new AccessDenied();
			},
		});
		await expect(run({ id: "a" })).rejects.toMatchObject({ status: 403 });
		await expect(run({ id: "a" }, { kind: "anonymous" })).rejects.toMatchObject(
			{ status: 401 },
		);
	});

	it("lets any other failure of a handler through unchanged", async () => {
		const { run } = fixture({
			handler: () => {
				throw new Error("database unavailable");
			},
		});
		await expect(run({ id: "a" })).rejects.toThrow("database unavailable");
	});

	it("validates the output against the action's schema", async () => {
		const { run } = fixture({ output: v.object({ echo: v.number() }) });
		await expect(run({ id: "a" })).rejects.toThrow();
	});

	it("passes the output through when the action declares none", async () => {
		const { run } = fixture();
		await expect(run({ id: "b" })).resolves.toEqual({ echo: "b" });
	});
});

describe("a protocol action", () => {
	it("checks its permission against the protocol it names, then runs the handler", async () => {
		const { handler, policy, protocolRef, meetingTypeRef, run } = fixture({
			scope: "protocol",
		});
		await expect(run({ id: "known" })).resolves.toEqual({ echo: "known" });
		expect(protocolRef).toHaveBeenCalledWith("known");
		expect(meetingTypeRef).not.toHaveBeenCalled();
		expect(policy.can).toHaveBeenCalledWith(
			USER,
			"builtin:todos.read",
			PROTOCOL,
		);
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it("refuses a protocol the caller may not use before the handler runs", async () => {
		const { handler, transact, run } = fixture({
			scope: "protocol",
			allowed: false,
		});
		await expect(run({ id: "known" })).rejects.toMatchObject({ status: 403 });
		expect(handler).not.toHaveBeenCalled();
		expect(transact).not.toHaveBeenCalled();
	});

	it("refuses a missing protocol exactly as one not allowed, so existence stays hidden", async () => {
		const { handler, policy, run } = fixture({ scope: "protocol" });
		await expect(run({ id: "missing" })).rejects.toMatchObject({ status: 403 });
		await expect(
			run({ id: "missing" }, { kind: "anonymous" }),
		).rejects.toMatchObject({ status: 401 });
		expect(policy.can).not.toHaveBeenCalled();
		expect(handler).not.toHaveBeenCalled();
	});

	it("refuses an input that names no protocol", async () => {
		const { handler, protocolRef, run } = fixture({ scope: "protocol" });
		await expect(run({})).rejects.toMatchObject({ status: 403 });
		expect(protocolRef).not.toHaveBeenCalled();
		expect(handler).not.toHaveBeenCalled();
	});
});

describe("a meeting-type action", () => {
	it("checks its permission against the meeting type it names, then runs the handler", async () => {
		const { handler, policy, meetingTypeRef, protocolRef, run } = fixture({
			scope: "type",
		});
		await expect(run({ id: "board" })).resolves.toEqual({ echo: "board" });
		expect(meetingTypeRef).toHaveBeenCalledWith("board");
		expect(protocolRef).not.toHaveBeenCalled();
		expect(policy.can).toHaveBeenCalledWith(USER, "builtin:todos.read", TYPE);
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it("refuses an unknown type exactly as one not allowed, and an input without a type", async () => {
		const { handler, policy, run } = fixture({ scope: "type" });
		await expect(run({ id: "missing" })).rejects.toMatchObject({ status: 403 });
		await expect(run({})).rejects.toMatchObject({ status: 403 });
		expect(policy.can).not.toHaveBeenCalled();
		expect(handler).not.toHaveBeenCalled();
	});

	it("refuses a type the caller may not use", async () => {
		const { handler, run } = fixture({ scope: "type", allowed: false });
		await expect(run({ id: "board" })).rejects.toMatchObject({ status: 403 });
		expect(handler).not.toHaveBeenCalled();
	});
});

describe("the actor an action sees", () => {
	it("carries the kind and the id, never the groups", () => {
		expect(actionActorOf(USER)).toEqual({ kind: "user", id: "u1" });
		expect(actionActorOf({ kind: "system" })).toEqual({ kind: "system" });
		expect(actionActorOf({ kind: "anonymous" })).toEqual({ kind: "anonymous" });
		expect(
			actionActorOf({
				kind: "token",
				id: "t1",
				scopes: new Set(),
			}),
		).toEqual({ kind: "token", id: "t1" });
	});
});
