import { describe, expect, it, vi } from "vitest";
import type { HookEngine } from "@tingbok/plugin-sdk/runtime";
import { permissionCheck, permissionCheckFrom } from "./hook.ts";

describe("permissionCheck", () => {
	it("denies nothing", () => {
		expect(
			permissionCheck({ kind: "system" }, "core:protocol.read", undefined),
		).toBe(true);
	});
});

describe("permissionCheckFrom", () => {
	it("asks the hook with the actor, the permission and the resource, and allows when it does not deny", () => {
		const denies = vi.fn<(point: string, payload: unknown) => boolean>(
			() => false,
		);
		const check = permissionCheckFrom(denies as HookEngine<unknown>["denies"]);
		const actor = {
			kind: "user" as const,
			id: "u1",
			groups: new Set<string>(),
		};
		const resource = { kind: "type" as const, id: "t1" };
		expect(check(actor, "core:protocol.read" as never, resource)).toBe(true);
		expect(denies).toHaveBeenCalledWith("permission.check", {
			actorId: "u1",
			permission: "core:protocol.read",
			resourceId: "t1",
		});
	});

	it("denies when the hook denies", () => {
		const check = permissionCheckFrom(
			(() => true) as HookEngine<unknown>["denies"],
		);
		expect(
			check({ kind: "anonymous" }, "core:protocol.read" as never, undefined),
		).toBe(false);
	});

	it("has no actor id for the system or an anonymous actor", () => {
		const denies = vi.fn<(point: string, payload: unknown) => boolean>(
			() => false,
		);
		const check = permissionCheckFrom(denies as HookEngine<unknown>["denies"]);
		check({ kind: "system" }, "p" as never, undefined);
		check({ kind: "anonymous" }, "p" as never, undefined);
		expect(
			denies.mock.calls.map(
				(call) => (call[1] as { actorId?: string }).actorId,
			),
		).toEqual([undefined, undefined]);
	});

	it("uses the token's own id", () => {
		const denies = vi.fn<(point: string, payload: unknown) => boolean>(
			() => false,
		);
		const check = permissionCheckFrom(denies as HookEngine<unknown>["denies"]);
		check(
			{
				kind: "token",
				id: "tok",
				ownerId: "u9",
				ownerGroups: new Set(),
				scopes: new Set(),
			},
			"p" as never,
			undefined,
		);
		expect(denies.mock.calls[0]?.[1]).toMatchObject({ actorId: "tok" });
	});
});
