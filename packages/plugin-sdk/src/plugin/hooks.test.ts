import * as v from "valibot";
import { typeStub } from "../../../../tests/helpers/type-stub.ts";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { I18nKey } from "../i18n/types.ts";
import type { Temporal } from "../time/index.ts";
import type { ProtocolStatus } from "../syntax/types.ts";
import type { PermissionId } from "./permissions.ts";
import {
	type HookMode,
	type HookName,
	type HookPointRef,
	type HookSpec,
	HookAbort,
	type Hooks,
} from "./hooks.ts";

// Through the index, as a plugin does it: two entry points would not see each other's points.
declare module "../index.ts" {
	interface PluginHookPoints {
		"test:todos/todo.created": HookSpec<{ todoId: string }, "after">;
	}
}

/** Core's own points: the type check of the whole app also sees the points of the built-in plugins. */
type CoreHookName<M extends HookMode> = Exclude<
	HookName<M>,
	`${string}:${string}/${string}`
>;

const hooks = typeStub<Hooks>();
const reason = Object.assign(() => "No", {
	key: "reason",
	parts: () => ["No"],
}) as unknown as I18nKey;

describe("hook payload typing", () => {
	it("types the payload of a core point per mode", () => {
		hooks.after("protocol.status-change", (payload) => {
			expectTypeOf(payload).toEqualTypeOf<
				Readonly<{
					protocolId: string;
					from: ProtocolStatus;
					to: ProtocolStatus;
				}>
			>();
		});
		hooks.after("user.updated", (payload) => {
			expectTypeOf(payload.changed).toExtend<
				readonly ("name" | "email" | "locale" | "username")[]
			>();
		});
	});

	it("lets a before handler return a partial patch or nothing", () => {
		hooks.before("protocol.create", (payload) => {
			expectTypeOf(payload.date).toEqualTypeOf<
				Temporal.PlainDate | Temporal.PlainDateTime | string
			>();
			return { title: "Weekly" };
		});
		hooks.before("protocol.create", () => {});
		// @ts-expect-error: the patch may only contain payload fields
		hooks.before("protocol.create", () => ({ nope: 1 }));
	});

	it("resolves to the point's result type", () => {
		hooks.resolve("time.timezone", (payload) => {
			expectTypeOf(payload.userId).toEqualTypeOf<string | undefined>();
			return "Europe/Berlin";
		});
		hooks.resolve("time.timezone", () => undefined);
		// @ts-expect-error: a time zone is a string
		hooks.resolve("time.timezone", () => 3);
	});

	it("only offers a point in the modes it supports", () => {
		// @ts-expect-error: status-change is an after point
		hooks.before("protocol.status-change", () => {});
		// @ts-expect-error: time.timezone is a resolve point
		hooks.after("time.timezone", () => {});
		// @ts-expect-error: unknown points are rejected
		hooks.after("protocol.nope", () => {});
		expectTypeOf<CoreHookName<"resolve">>().toEqualTypeOf<
			"time.timezone" | "permission.check" | "seo.indexing"
		>();
		expectTypeOf<CoreHookName<"collect">>().toEqualTypeOf<
			| "mention.resolve"
			| "mention.suggest"
			| "lint.directory"
			| "lint.occurrences"
			| "protocol.badges"
			| "export.pdf.section"
		>();
	});

	it("types another plugin's point through PluginHookPoints", () => {
		hooks.after("test:todos/todo.created", (payload) => {
			expectTypeOf(payload).toEqualTypeOf<Readonly<{ todoId: string }>>();
		});
	});

	it("types a plugin's own point from its schema", () => {
		const point = hooks.defineHook(
			"budget.exceeded",
			v.object({ amount: v.number() }),
		);
		expectTypeOf(point).toExtend<
			HookPointRef<{ amount: number }, HookMode, unknown>
		>();
		hooks.after(point, (payload) => {
			expectTypeOf(payload.amount).toEqualTypeOf<number>();
		});
	});

	it("wraps with a next function", () => {
		hooks.wrap("seo.robots-txt", async (next) => next());
	});

	it("types the group change as one user's added and removed groups", () => {
		hooks.after("group.changed", (payload) => {
			expectTypeOf(payload.added).toEqualTypeOf<string[]>();
			expectTypeOf(payload.userId).toEqualTypeOf<string>();
		});
	});

	it("keeps permission.check handlers synchronous", () => {
		hooks.resolve("permission.check", (payload) => {
			expectTypeOf(payload.permission).toEqualTypeOf<PermissionId>();
			return payload.actorId === undefined ? undefined : false;
		});
		// @ts-expect-error: the permission policy cannot await a handler
		hooks.resolve("permission.check", async () => false);
	});

	it("runs a point and types what it returns", async () => {
		const timezone = await hooks.run("time.timezone", { userId: "u" });
		expectTypeOf(timezone).toEqualTypeOf<string | undefined>();
		const payload = await hooks.run("protocol.before-publish", {
			protocolId: "p",
			typeId: "t",
		});
		expectTypeOf(payload).toEqualTypeOf<{
			protocolId: string;
			typeId: string;
		} | void>();
		const point = hooks.defineHook("budget.exceeded", v.object({}));
		const result = await hooks.run(point, {}, { inner: async () => 1 });
		expectTypeOf(result).toEqualTypeOf<unknown>();
	});
});

describe("HookAbort", () => {
	it("carries the reason message", () => {
		const abort = new HookAbort(reason);
		expect(abort).toBeInstanceOf(Error);
		expect(abort.name).toBe("HookAbort");
		expect(abort.reason).toBe(reason);
		expect(abort.message).toBe("Hook aborted: reason");
	});
});
