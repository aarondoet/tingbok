import { describe, expect, it, vi } from "vitest";
import type { I18nKey } from "#lib/i18n/runtime.ts";
import {
	anonymous,
	protocolRef,
	snapshot,
	system,
	token,
	typeAccess,
	typeRef,
	user,
} from "../../../../tests/helpers/permissions.ts";
import { corePermissions } from "./core.ts";
import { createPolicy } from "./policy.ts";
import { buildRegistry, type PermissionSet } from "@tingbok/plugin-sdk/runtime";
import type {
	PermissionCheck,
	PermissionDef,
	PermissionId,
	TypeAccessSnapshot,
} from "./types.ts";

const label = (() => "label") as unknown as I18nKey;

const types = snapshot({
	t: typeAccess(
		{
			public: ["member"],
			internal: ["board-member"],
			editorial: ["recorder"],
			manage: ["chair"],
		},
		true,
	),
	open: typeAccess({ manage: ["chair"] }),
	other: typeAccess({ internal: ["board-member"] }),
});

function policyOf(
	sets: PermissionSet[] = [corePermissions],
	options: { types?: TypeAccessSnapshot; check?: PermissionCheck } = {},
) {
	return createPolicy({
		registry: buildRegistry(sets),
		types: options.types ?? types,
		adminGroup: "admin",
		check: options.check,
	});
}

function plugin(...permissions: PermissionDef[]): PermissionSet {
	return { owner: "builtin:x", permissions };
}

const policy = policyOf();

describe("groups", () => {
	it("are a user's snapshot; a system key, the system and anonymous visitors have none", () => {
		const member = user("member", "admin");
		expect([...policy.groupsOf(member)]).toEqual(["member", "admin"]);
		expect(policy.hasGroup(member, "member")).toBe(true);
		expect(policy.hasGroup(member, "Member")).toBe(false);
		expect(policy.groupsOf(token(["core:protocol.read"])).size).toBe(0);
		expect(policy.groupsOf(system).size).toBe(0);
		expect(policy.groupsOf(anonymous).size).toBe(0);
		expect(policy.hasGroup(anonymous, "member")).toBe(false);
	});

	it("make admins of the admin group's members only; a system key is never an admin", () => {
		expect(policy.isAdmin(user("admin"))).toBe(true);
		expect(policy.isAdmin(user("admins"))).toBe(false);
		expect(policy.isAdmin(token([]))).toBe(false);
		expect(policy.isAdmin(system)).toBe(false);
		expect(policy.isAdmin(anonymous)).toBe(false);
	});
});

describe("accessLevel", () => {
	it("is the highest list that contains one of the user's groups", () => {
		expect(policy.accessLevel(user("member"), typeRef("t"))).toBe("public");
		expect(policy.accessLevel(user("member", "recorder"), typeRef("t"))).toBe(
			"editorial",
		);
		expect(policy.accessLevel(user("chair"), protocolRef("t"))).toBe("manage");
		expect(policy.accessLevel(user("outsider"), typeRef("t"))).toBe("none");
		expect(policy.accessLevel(user("board-member"), typeRef("other"))).toBe(
			"internal",
		);
	});

	it("gives every signed-in user public when the public list is empty", () => {
		expect(policy.accessLevel(user(), typeRef("open"))).toBe("public");
		expect(policy.accessLevel(user("chair"), typeRef("open"))).toBe("manage");
		expect(
			policy.accessLevel(token(["core:protocol.read"]), typeRef("open")),
		).toBe("public");
		expect(policy.accessLevel(anonymous, protocolRef("open", true))).toBe(
			"none",
		);
	});

	it("is manage for admins and the system, and none on an unknown type", () => {
		expect(policy.accessLevel(user("admin"), typeRef("other"))).toBe("manage");
		expect(policy.accessLevel(system, typeRef("other"))).toBe("manage");
		expect(policy.accessLevel(system, typeRef("unknown"))).toBe("none");
		expect(policy.accessLevel(user("admin"), protocolRef("unknown"))).toBe(
			"none",
		);
	});

	it("is public for anonymous visitors only on published protocols of open types", () => {
		expect(policy.accessLevel(anonymous, protocolRef("t", true))).toBe(
			"public",
		);
		expect(policy.accessLevel(anonymous, protocolRef("t"))).toBe("none");
		expect(policy.accessLevel(anonymous, typeRef("t"))).toBe("none");
		expect(policy.accessLevel(anonymous, protocolRef("other", true))).toBe(
			"none",
		);
	});

	it("gives a system key the level of its scopes on every type, whatever groups exist", () => {
		const keyWith = (...scopes: PermissionId[]) => token(scopes);
		const at = (actor = keyWith()) => policy.accessLevel(actor, typeRef("t"));
		expect(at(keyWith("core:meeting-type.manage"))).toBe("manage");
		expect(at(keyWith("core:protocol.edit"))).toBe("editorial");
		expect(at(keyWith("core:protocol.read-internal"))).toBe("internal");
		expect(at(keyWith("core:protocol.read"))).toBe("public");
		expect(at(keyWith("core:audit.read"))).toBe("none");
		expect(at(keyWith())).toBe("none");
		// The highest scope decides, on every type alike.
		expect(
			policy.accessLevel(
				token(["core:meeting-type.manage", "core:protocol.edit"]),
				typeRef("other"),
			),
		).toBe("manage");
		// A key scoped to the type admin permission manages every type.
		expect(
			policy.accessLevel(token(["core:meeting-type.admin"]), typeRef("other")),
		).toBe("manage");
	});
});

describe("can and filter", () => {
	it("deny an unknown permission", () => {
		const unknown = "core:nothing.here" as PermissionId;
		for (const actor of [user("admin"), system, anonymous]) {
			expect(policy.can(actor, unknown, typeRef("t"))).toBe(false);
			expect(policy.filter(actor, unknown)).toEqual({ kind: "none" });
		}
	});

	it("list the types a level rule covers", () => {
		expect(policy.filter(user("board-member"), "core:history.read")).toEqual({
			kind: "types",
			typeIds: ["other", "t"],
		});
		// Both have an empty public list.
		expect(policy.filter(user(), "core:protocol.read")).toEqual({
			kind: "types",
			typeIds: ["open", "other"],
		});
		expect(policy.filter(user("admin"), "core:protocol.delete")).toEqual({
			kind: "all",
		});
		expect(policy.filter(system, "core:audit.read")).toEqual({ kind: "all" });
	});

	it("give anonymous visitors the published protocols of open types, and only core:protocol.read", () => {
		expect(policy.filter(anonymous, "core:protocol.read")).toEqual({
			kind: "published",
			typeIds: ["t"],
		});
		expect(policy.filter(anonymous, "core:meeting-type.read")).toEqual({
			kind: "none",
		});
		expect(policy.filter(anonymous, "core:token.create")).toEqual({
			kind: "none",
		});
		expect(policy.can(anonymous, "core:token.create")).toBe(false);
	});

	it("give anonymous visitors nothing that a permission's rule does not grant them", () => {
		const strict = policyOf([
			{
				owner: "core",
				permissions: [
					{
						id: "core:protocol.read",
						scope: "type",
						rule: { level: "internal" },
						label,
					},
				],
			},
		]);
		expect(
			strict.can(anonymous, "core:protocol.read", protocolRef("t", true)),
		).toBe(false);
		expect(strict.filter(anonymous, "core:protocol.read")).toEqual({
			kind: "published",
			typeIds: [],
		});
	});

	it("grant a permission whose own rule is anyone to everyone, anonymous visitors included", () => {
		const id = "builtin:x.choose";
		const open = policyOf([
			corePermissions,
			plugin(
				{ id, scope: "global", rule: { anyone: true }, label },
				{
					id: "builtin:x.implied",
					scope: "global",
					rule: { admin: true },
					label,
					impliedBy: [id],
				},
			),
		]);
		for (const actor of [anonymous, user("outsider"), user("admin"), system]) {
			expect(open.can(actor, id)).toBe(true);
			expect(open.filter(actor, id)).toEqual({ kind: "all" });
		}
		// A token still needs it in its scopes.
		expect(open.can(token([id]), id)).toBe(true);
		expect(open.can(token(["core:token.create"]), id)).toBe(false);
		// Only its own rule opens it to anonymous visitors, not an implication.
		expect(open.can(user("outsider"), "builtin:x.implied")).toBe(true);
		expect(open.can(anonymous, "builtin:x.implied")).toBe(false);
		expect(open.filter(anonymous, "builtin:x.implied")).toEqual({
			kind: "none",
		});
		expect(open.can(anonymous, "builtin:x.unknown")).toBe(false);
		// Not even core:protocol.read, when an anyone permission implies it.
		const implying = policyOf([
			{
				owner: "core",
				permissions: [
					{
						id: "core:protocol.read",
						scope: "type",
						rule: { level: "public" },
						label,
						impliedBy: ["core:x.choose"],
					},
					{
						id: "core:x.choose",
						scope: "global",
						rule: { anyone: true },
						label,
					},
				],
			},
		]);
		expect(
			implying.can(anonymous, "core:protocol.read", protocolRef("open")),
		).toBe(false);
		expect(
			implying.can(user("outsider"), "core:protocol.read", protocolRef("open")),
		).toBe(true);
		// The permission.check hook can still deny.
		const hooked = policyOf(
			[
				corePermissions,
				plugin({ id, scope: "global", rule: { anyone: true }, label }),
			],
			{ check: () => false },
		);
		expect(hooked.can(anonymous, id)).toBe(false);
	});

	it("evaluate an anyType rule over every type", () => {
		const anyType = policyOf([
			corePermissions,
			plugin({
				id: "builtin:x.manage",
				scope: "global",
				rule: { anyType: "manage" },
				label,
			}),
		]);
		const id = "builtin:x.manage";
		expect(anyType.can(user("chair"), id)).toBe(true);
		expect(anyType.filter(user("chair"), id)).toEqual({ kind: "all" });
		expect(anyType.can(user("recorder"), id)).toBe(false);
		expect(anyType.filter(user("recorder"), id)).toEqual({ kind: "none" });
		expect(anyType.can(token([id]), id)).toBe(true);
		expect(anyType.can(anonymous, id)).toBe(false);
		expect(
			policyOf(
				[
					corePermissions,
					plugin({ id, scope: "global", rule: { anyType: "public" }, label }),
				],
				{
					types: snapshot({}),
				},
			).can(user("chair"), id),
		).toBe(false);
	});

	it("grant a type-scoped authenticated rule on every known type", () => {
		const open = policyOf([
			plugin({
				id: "builtin:x.print",
				scope: "type",
				rule: { authenticated: true },
				label,
			}),
		]);
		expect(open.can(user(), "builtin:x.print", typeRef("other"))).toBe(true);
		expect(open.can(user(), "builtin:x.print")).toBe(false);
		expect(open.filter(user(), "builtin:x.print")).toEqual({ kind: "all" });
	});

	it("merge the types of every source into the filter", () => {
		const merged = policyOf([
			plugin(
				{
					id: "builtin:x.a",
					scope: "type",
					rule: { level: "manage" },
					label,
					impliedBy: ["builtin:x.b", "builtin:x.c"],
				},
				{
					id: "builtin:x.b",
					scope: "type",
					rule: { level: "internal" },
					label,
				},
				{ id: "builtin:x.c", scope: "type", rule: { level: "manage" }, label },
				{
					id: "builtin:x.d",
					scope: "type",
					rule: { level: "manage" },
					label,
					impliedBy: ["builtin:x.e"],
				},
				{
					id: "builtin:x.e",
					scope: "global",
					rule: { authenticated: true },
					label,
				},
			),
		]);
		expect(merged.filter(user("board-member", "chair"), "builtin:x.a")).toEqual(
			{
				kind: "types",
				typeIds: ["open", "other", "t"],
			},
		);
		expect(merged.filter(user("outsider"), "builtin:x.d")).toEqual({
			kind: "all",
		});
		expect(merged.can(user("outsider"), "builtin:x.d", typeRef("t"))).toBe(
			true,
		);
	});
});

describe("the core implications", () => {
	const IMPLICATIONS: [PermissionId, PermissionId][] = [
		["core:protocol.edit", "core:protocol.read-internal"],
		["core:protocol.read-internal", "core:protocol.read"],
		["core:meeting-type.admin", "core:meeting-type.manage"],
		["core:token.manage", "core:token.create"],
	];

	it("are declared, and closed transitively", () => {
		const registry = buildRegistry([corePermissions]);
		for (const [source, target] of IMPLICATIONS) {
			expect(registry.get(target)!.impliedBy).toContain(source);
		}
		expect([...registry.get("core:protocol.read")!.sources].sort()).toEqual([
			"core:protocol.edit",
			"core:protocol.read-internal",
		]);
		expect(registry.warnings).toEqual([]);
	});

	it.each(IMPLICATIONS)("%s grants %s", (source, target) => {
		// With the target's rule tightened to admins and the source open to everyone signed in,
		// only the implication can grant the target.
		const permissions = corePermissions.permissions.map((def) =>
			def.id === target
				? { ...def, rule: { admin: true } as const }
				: def.id === source
					? { ...def, rule: { authenticated: true } as const }
					: def,
		);
		const rewired = policyOf([{ owner: "core", permissions }]);
		const without = policyOf([
			{
				owner: "core",
				permissions: permissions.map((def) =>
					def.id === target ? { ...def, impliedBy: [] } : def,
				),
			},
		]);
		const resource =
			permissions.find((def) => def.id === target)!.scope === "type"
				? typeRef("t")
				: undefined;
		const actor = user("outsider");
		expect(without.can(actor, target, resource)).toBe(false);
		expect(rewired.can(actor, target, resource)).toBe(true);
		expect(rewired.filter(actor, target)).toEqual({ kind: "all" });
	});
});

describe("the permission.check hook", () => {
	const sets = [
		plugin(
			{
				id: "builtin:x.edit",
				scope: "type",
				rule: { level: "editorial" },
				label,
			},
			{
				id: "builtin:x.read",
				scope: "type",
				rule: { level: "manage" },
				label,
				impliedBy: ["builtin:x.edit", "builtin:x.admin"],
			},
			{ id: "builtin:x.admin", scope: "global", label },
		),
	];

	it("runs on the permission with its resource, and may deny", () => {
		const check = vi.fn<PermissionCheck>(() => false);
		const hooked = policyOf(sets, { check });
		expect(hooked.can(user("chair"), "builtin:x.read", typeRef("t"))).toBe(
			false,
		);
		expect(check).toHaveBeenCalledWith(
			user("chair"),
			"builtin:x.read",
			typeRef("t"),
		);
		expect(hooked.can(system, "builtin:x.admin")).toBe(false);
		expect(check).toHaveBeenLastCalledWith(
			system,
			"builtin:x.admin",
			undefined,
		);
	});

	it("on a source blocks the grant derived from it", () => {
		const check: PermissionCheck = (_actor, permission) =>
			permission !== "builtin:x.edit";
		const hooked = policyOf(sets, { check });
		expect(
			policyOf(sets).can(user("recorder"), "builtin:x.read", typeRef("t")),
		).toBe(true);
		expect(hooked.can(user("recorder"), "builtin:x.read", typeRef("t"))).toBe(
			false,
		);
		// The manager holds it by its own rule.
		expect(hooked.can(user("chair"), "builtin:x.read", typeRef("t"))).toBe(
			true,
		);
	});

	it("does not narrow the filter, which works per type", () => {
		const hooked = policyOf(sets, { check: () => false });
		expect(hooked.filter(user("chair"), "builtin:x.read")).toEqual({
			kind: "types",
			typeIds: ["open", "t"],
		});
	});
});

describe("anonymous visitors and tokens", () => {
	it("never get more than core:protocol.read through an implication", () => {
		const implied = policyOf([
			corePermissions,
			plugin({
				id: "builtin:x.view",
				scope: "type",
				rule: { admin: true },
				label,
				impliedBy: ["core:protocol.read"],
			}),
		]);
		expect(implied.can(user("member"), "builtin:x.view", typeRef("t"))).toBe(
			true,
		);
		expect(
			implied.can(anonymous, "core:protocol.read", protocolRef("t", true)),
		).toBe(true);
		expect(
			implied.can(anonymous, "builtin:x.view", protocolRef("t", true)),
		).toBe(false);
		expect(implied.filter(anonymous, "builtin:x.view")).toEqual({
			kind: "none",
		});
	});

	it("close a system key's scopes under implications and ignore unknown scopes", () => {
		const scoped = token([
			"core:protocol.edit",
			"core:nothing.here" as PermissionId,
		]);
		expect(policy.can(scoped, "core:protocol.read", typeRef("t"))).toBe(true);
		expect(
			policy.can(scoped, "core:protocol.read-internal", typeRef("t")),
		).toBe(true);
		expect(policy.can(scoped, "core:protocol.delete", typeRef("t"))).toBe(
			false,
		);
		expect(policy.filter(scoped, "core:protocol.delete")).toEqual({
			kind: "none",
		});
		// A key holds its scopes on every type, so its list filter covers all of them.
		expect(policy.filter(scoped, "core:protocol.read")).toEqual({
			kind: "all",
		});
		expect(policy.can(scoped, "core:nothing.here" as PermissionId)).toBe(false);
		// The closure is computed once per scope set.
		expect(policy.can(scoped, "core:protocol.edit", typeRef("t"))).toBe(true);
	});

	it("hold their scopes on every type, and only on a known type", () => {
		const key = token(["core:protocol.edit"]);
		expect(policy.can(key, "core:protocol.edit", typeRef("t"))).toBe(true);
		expect(policy.can(key, "core:protocol.edit", typeRef("other"))).toBe(true);
		expect(policy.can(key, "core:protocol.edit", typeRef("unknown"))).toBe(
			false,
		);
		expect(policy.can(key, "core:protocol.edit")).toBe(false);
		expect(policy.can(key, "core:audit.read")).toBe(false);
	});
});
