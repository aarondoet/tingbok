import { describe, expect, it } from "vitest";
import type { CurrentGroups } from "../auth/groups.ts";
import {
	allowsPluginActor,
	type PluginPermissionDeps,
} from "./plugin-check.ts";
import type { Policy } from "./policy.ts";
import type { Actor, PermissionId } from "./types.ts";

const PERMISSION = "builtin:printer.print" as PermissionId;

/** A policy that grants the permission to a user with a "staff" group, to every system actor, and admins everything. */
function policyWith(admins: readonly string[] = []) {
	const asked: Actor[] = [];
	const policy = {
		isAdmin: (actor: Actor) =>
			actor.kind === "user" && admins.includes(actor.id),
		hasGroup: (actor: Actor, group: string) =>
			actor.kind === "user" && actor.groups.has(group),
		can: (actor: Actor) => {
			asked.push(actor);
			return (
				actor.kind === "system" ||
				(actor.kind === "user" && actor.groups.has("staff"))
			);
		},
	} as unknown as Policy;
	return { policy, asked };
}

function depsWith(
	policy: Policy,
	groups: Record<string, CurrentGroups> = {},
): PluginPermissionDeps {
	return {
		loadPolicy: async () => policy,
		groups: {
			current: async (userId) =>
				groups[userId] ?? { kind: "groups", groups: new Set() },
		},
	};
}

describe("the plugin's actor-aware permission check", () => {
	it("checks a user with the current groups the account has", async () => {
		const { policy, asked } = policyWith();
		const deps = depsWith(policy, {
			ana: { kind: "groups", groups: new Set(["staff"]) },
		});
		await expect(
			allowsPluginActor(deps, { kind: "user", id: "ana" }, PERMISSION),
		).resolves.toBe(true);
		expect(asked).toEqual([
			{ kind: "user", id: "ana", groups: new Set(["staff"]) },
		]);
	});

	it("refuses a user the policy does not grant the permission to", async () => {
		const { policy } = policyWith();
		await expect(
			allowsPluginActor(
				depsWith(policy),
				{ kind: "user", id: "bo" },
				PERMISSION,
			),
		).resolves.toBe(false);
	});

	it("refuses a user whose account has ended", async () => {
		const { policy } = policyWith();
		const deps = depsWith(policy, { ana: { kind: "ended" } as CurrentGroups });
		await expect(
			allowsPluginActor(deps, { kind: "user", id: "ana" }, PERMISSION),
		).resolves.toBe(false);
	});

	it("refuses a user actor without an id, and a token", async () => {
		const { policy } = policyWith();
		const deps = depsWith(policy);
		await expect(
			allowsPluginActor(deps, { kind: "user" }, PERMISSION),
		).resolves.toBe(false);
		await expect(
			allowsPluginActor(deps, { kind: "token", id: "t-1" }, PERMISSION),
		).resolves.toBe(false);
	});

	it("answers for the system and anonymous actors by the policy", async () => {
		const { policy } = policyWith();
		const deps = depsWith(policy);
		await expect(
			allowsPluginActor(deps, { kind: "system" }, PERMISSION),
		).resolves.toBe(true);
		await expect(
			allowsPluginActor(deps, { kind: "anonymous" }, PERMISSION),
		).resolves.toBe(false);
	});

	it("requires membership of one of the given groups, and lets an admin pass", async () => {
		const { policy } = policyWith(["admin-ana"]);
		const deps = depsWith(policy, {
			ana: { kind: "groups", groups: new Set(["staff", "board"]) },
			"admin-ana": { kind: "groups", groups: new Set(["staff"]) },
			bo: { kind: "groups", groups: new Set(["staff"]) },
		});
		const ask = (id: string, groups: string[]) =>
			allowsPluginActor(deps, { kind: "user", id }, PERMISSION, { groups });
		await expect(ask("ana", ["board", "finance"])).resolves.toBe(true);
		await expect(ask("ana", ["finance"])).resolves.toBe(false);
		await expect(ask("bo", ["board"])).resolves.toBe(false);
		await expect(ask("admin-ana", ["finance"])).resolves.toBe(true);
	});

	it("ignores an empty group list, and never applies groups to the system actor", async () => {
		const { policy } = policyWith();
		const deps = depsWith(policy, {
			ana: { kind: "groups", groups: new Set(["staff"]) },
		});
		await expect(
			allowsPluginActor(deps, { kind: "user", id: "ana" }, PERMISSION, {
				groups: [],
			}),
		).resolves.toBe(true);
		await expect(
			allowsPluginActor(deps, { kind: "system" }, PERMISSION, {
				groups: ["finance"],
			}),
		).resolves.toBe(true);
	});
});
