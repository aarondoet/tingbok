import { describe, expect, it } from "vitest";
import { allowsPluginActor } from "./plugin-check.ts";
import type { Policy } from "./policy.ts";
import type { Actor, PermissionId, Resource } from "./types.ts";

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

const userIn = (id: string, ...groups: string[]): Actor => ({
	kind: "user",
	id,
	groups: new Set(groups),
});

const ask = (
	policy: Policy,
	actor: Actor,
	groups?: string[],
	resource?: { protocolId: string } | { typeId: string },
) =>
	allowsPluginActor(
		{
			loadPolicy: async () => policy,
			actor: () => actor,
			protocolRef: async (id) =>
				id === "p-1"
					? { kind: "protocol", id, typeId: "t-1", published: false }
					: undefined,
			meetingTypeRef: async (id) =>
				id === "t-1" ? { kind: "type", id } : undefined,
		},
		{
			permission: PERMISSION,
			...(groups === undefined ? {} : { groups }),
			...(resource === undefined ? {} : { resource }),
		},
	);

describe("the permission check of plugins", () => {
	it("asks the policy about whoever the code acts for", async () => {
		const { policy, asked } = policyWith();
		const ana = userIn("ana", "staff");
		await expect(ask(policy, ana)).resolves.toBe(true);
		await expect(ask(policy, userIn("bo"))).resolves.toBe(false);
		await expect(ask(policy, { kind: "system" })).resolves.toBe(true);
		await expect(ask(policy, { kind: "anonymous" })).resolves.toBe(false);
		expect(asked[0]).toBe(ana);
	});

	it("requires membership of one of the given groups, and lets an admin pass", async () => {
		const { policy } = policyWith(["admin-ana"]);
		const ana = userIn("ana", "staff", "board");
		await expect(ask(policy, ana, ["board", "finance"])).resolves.toBe(true);
		await expect(ask(policy, ana, ["finance"])).resolves.toBe(false);
		await expect(ask(policy, userIn("bo", "staff"), ["board"])).resolves.toBe(
			false,
		);
		await expect(
			ask(policy, userIn("admin-ana", "staff"), ["finance"]),
		).resolves.toBe(true);
	});

	it("asks about one protocol or meeting type, and says no to one that does not exist", async () => {
		const asked: (Resource | undefined)[] = [];
		const policy = {
			can: (_actor: Actor, _permission: string, resource?: Resource) => {
				asked.push(resource);
				return true;
			},
		} as unknown as Policy;
		const ana = userIn("ana");
		await expect(ask(policy, ana, [], { typeId: "t-1" })).resolves.toBe(true);
		await expect(ask(policy, ana, [], { protocolId: "p-1" })).resolves.toBe(
			true,
		);
		expect(asked).toEqual([
			{ kind: "type", id: "t-1" },
			{ kind: "protocol", id: "p-1", typeId: "t-1", published: false },
		]);
		await expect(ask(policy, ana, [], { typeId: "gone" })).resolves.toBe(false);
		await expect(ask(policy, ana, [], { protocolId: "gone" })).resolves.toBe(
			false,
		);
		expect(asked).toHaveLength(2);
		// The system may do everything, also with what is gone by now.
		await expect(
			ask(policy, { kind: "system" }, [], { typeId: "gone" }),
		).resolves.toBe(true);
	});

	it("ignores an empty group list, and never applies groups to the system", async () => {
		const { policy } = policyWith();
		await expect(ask(policy, userIn("ana", "staff"), [])).resolves.toBe(true);
		await expect(ask(policy, { kind: "system" }, ["finance"])).resolves.toBe(
			true,
		);
	});
});
