/*
 * The v1 permission matrix for every actor kind: each core permission, at each level
 * on a type, for users, tokens, admins, the system and anonymous visitors. `can` and `filter` must
 * agree on every row. A new core permission adds its row here.
 */
import { describe, expect, it } from "vitest";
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
import { filterAllows } from "./filter.ts";
import { createPolicy } from "./policy.ts";
import { buildRegistry } from "@tingbok/plugin-sdk/runtime";
import type {
	Actor,
	Level,
	PermissionId,
	PermissionScope,
	Resource,
} from "./types.ts";

type Requirement = Level | "admin" | "authenticated" | "anyone";

/** permission × scope × who holds it. */
const MATRIX: [PermissionId, PermissionScope, Requirement][] = [
	["core:protocol.read", "type", "public"],
	["core:meeting-type.read", "type", "public"],
	["core:protocol.read-internal", "type", "internal"],
	["core:history.read", "type", "internal"],
	["core:protocol.create", "type", "editorial"],
	["core:protocol.edit", "type", "editorial"],
	["core:protocol.publish", "type", "editorial"],
	["core:protocol.indexing", "type", "editorial"],
	["core:history.restore", "type", "editorial"],
	["core:attachment.upload", "type", "editorial"],
	["core:attachment.manage", "global", "admin"],
	["core:protocol.unpublish", "type", "manage"],
	["core:protocol.delete", "type", "manage"],
	["core:protocol.agenda.override", "type", "manage"],
	["core:meeting-type.manage", "type", "manage"],
	["core:meeting-type.admin", "global", "admin"],
	["core:audit.read", "global", "admin"],
	["core:permission.read", "global", "admin"],
	["core:plugin.manage", "global", "admin"],
	["core:webhook.manage", "global", "admin"],
	["core:instance.export", "global", "admin"],
	["core:template.manage", "global", "admin"],
	["core:seo.manage", "global", "admin"],
	["core:token.manage", "global", "admin"],
	["core:token.create", "global", "authenticated"],
	["core:session.manage", "global", "authenticated"],
	["core:locale.choose", "global", "anyone"],
];

const ORDER: Requirement[] = ["public", "internal", "editorial", "manage"];

/** The actors: a user at every level on type `t`, an admin, tokens, the system and anonymous. */
const ACTORS: {
	name: string;
	actor: Actor;
	/** Its level on `t` (`none` below public), or `admin`/`system`/`anonymous`. */
	holds: Level | "none" | "admin" | "system" | "anonymous" | "key";
	/** For system keys: the permissions its scopes cover, closed under implications. */
	scopes?: PermissionId[];
}[] = [
	{ name: "user without a level", actor: user("outsider"), holds: "none" },
	{ name: "user at public", actor: user("member"), holds: "public" },
	{ name: "user at internal", actor: user("board-member"), holds: "internal" },
	{ name: "user at editorial", actor: user("recorder"), holds: "editorial" },
	{ name: "user at manage", actor: user("chair", "member"), holds: "manage" },
	{ name: "admin", actor: user("admin"), holds: "admin" },
	{
		name: "system key scoped to edit",
		actor: token(["core:protocol.edit"]),
		holds: "key",
		scopes: [
			"core:protocol.edit",
			"core:protocol.read-internal",
			"core:protocol.read",
		],
	},
	{
		name: "system key scoped to read",
		actor: token(["core:protocol.read"]),
		holds: "key",
		scopes: ["core:protocol.read"],
	},
	{
		name: "system key scoped to token.manage",
		actor: token(["core:token.manage"]),
		holds: "key",
		scopes: ["core:token.manage", "core:token.create"],
	},
	{ name: "system", actor: system, holds: "system" },
	{ name: "anonymous", actor: anonymous, holds: "anonymous" },
];

/** Whether the actor's groups satisfy the requirement on `t`. A system key has no groups. */
function byGroups(
	holds: (typeof ACTORS)[number]["holds"],
	requirement: Requirement,
): boolean {
	if (holds === "admin" || holds === "system") return true;
	if (requirement === "anyone") return true;
	if (holds === "anonymous" || holds === "key") return false;
	if (requirement === "authenticated") return true;
	if (requirement === "admin") return false;
	return holds !== "none" && ORDER.indexOf(holds) >= ORDER.indexOf(requirement);
}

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
	// A type for nobody in particular: only admins and the system have a level on it.
	closed: typeAccess({ public: ["somebody-else"] }),
});

const policy = createPolicy({
	registry: buildRegistry([corePermissions]),
	types,
	adminGroup: "admin",
});

const RESOURCES: { name: string; resource: Resource }[] = [
	{ name: "the type", resource: typeRef("t") },
	{ name: "a draft protocol", resource: protocolRef("t") },
	{ name: "a published protocol", resource: protocolRef("t", true) },
];

describe("the v1 permission matrix", () => {
	it("lists every core permission", () => {
		expect(MATRIX.map(([id]) => id).sort()).toEqual(
			corePermissions.permissions.map((p) => p.id).sort(),
		);
		for (const [id, scope] of MATRIX) {
			expect(corePermissions.permissions.find((p) => p.id === id)!.scope).toBe(
				scope,
			);
		}
	});

	describe.each(ACTORS)("$name", ({ actor, holds, scopes }) => {
		const expected = (
			permission: PermissionId,
			requirement: Requirement,
			resource: Resource | undefined,
		): boolean => {
			if (holds === "anonymous") {
				if (requirement === "anyone") return true;
				return (
					permission === "core:protocol.read" &&
					resource?.kind === "protocol" &&
					resource.published
				);
			}
			// A system key holds its scopes on every type, whatever the requirement.
			if (holds === "key") return scopes!.includes(permission);
			if (scopes && !scopes.includes(permission)) return false;
			return byGroups(holds, requirement);
		};

		it.each(MATRIX)("%s (%s, %s)", (permission, scope, requirement) => {
			const filter = policy.filter(actor, permission);
			if (scope === "global") {
				const allowed = expected(permission, requirement, undefined);
				expect(policy.can(actor, permission)).toBe(allowed);
				expect(filter.kind === "all").toBe(allowed);
				return;
			}
			// A type-scoped permission without a resource is denied.
			expect(policy.can(actor, permission)).toBe(false);
			for (const { name, resource } of RESOURCES) {
				const allowed = expected(permission, requirement, resource);
				expect(policy.can(actor, permission, resource), name).toBe(allowed);
				expect(filterAllows(filter, resource), name).toBe(allowed);
			}
			// Nobody but admins and the system has a level on the closed type.
			const closed =
				holds === "key" ||
				byGroups(
					holds === "admin" || holds === "system" ? holds : "none",
					requirement,
				);
			const allowedOnClosed =
				closed && (!scopes || scopes.includes(permission));
			expect(policy.can(actor, permission, typeRef("closed"))).toBe(
				allowedOnClosed,
			);
			expect(filterAllows(filter, typeRef("closed"))).toBe(allowedOnClosed);
			// An unknown type is a missing resource: denied for everyone.
			expect(policy.can(actor, permission, typeRef("unknown"))).toBe(false);
		});
	});
});
