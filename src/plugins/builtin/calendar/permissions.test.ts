/*
 * The matrix of `builtin:calendar.shared-names` (the names of the shared calendars, for a meeting type's
 * receiver list): who holds it, for the actors the core matrix uses. Only a manager of some meeting type
 * holds it; the account data stays with `builtin:calendar.manage`.
 */
import { describe, expect, it } from "vitest";
import {
	anonymous,
	snapshot,
	system,
	token,
	typeAccess,
	user,
} from "../../../../tests/helpers/permissions.ts";
import { corePermissions } from "../../../lib/server/permissions/core.ts";
import { createPolicy } from "../../../lib/server/permissions/policy.ts";
import type {
	Actor,
	PermissionId,
} from "../../../lib/server/permissions/types.ts";
import { buildRegistry } from "@tingbok/plugin-sdk/runtime";
import manifest from "./manifest.ts";

const SHARED_NAMES = "builtin:calendar.shared-names" as PermissionId;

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
});

const policy = createPolicy({
	registry: buildRegistry([
		corePermissions,
		{ owner: "builtin:calendar", permissions: manifest.permissions! },
	]),
	types,
	adminGroup: "admin",
});

const CASES: [name: string, actor: Actor, holds: boolean][] = [
	["a user without a level", user("outsider"), false],
	["a user at public", user("member"), false],
	["a user at internal", user("board-member"), false],
	["a user at editorial", user("recorder"), false],
	["a user at manage on a type", user("chair", "member"), true],
	["an admin", user("admin"), true],
	[
		"a token without the permission",
		token(["builtin:calendar.manage" as PermissionId]),
		false,
	],
	["the system", system, true],
	["anonymous", anonymous, false],
];

describe("builtin:calendar.shared-names", () => {
	it("is declared globally, for anyone who manages a meeting type", () => {
		expect(manifest.permissions).toContainEqual(
			expect.objectContaining({
				id: SHARED_NAMES,
				scope: "global",
				rule: { anyType: "manage" },
			}),
		);
	});

	for (const [name, actor, holds] of CASES) {
		it(`${holds ? "grants" : "refuses"} ${name}`, () => {
			expect(policy.can(actor, SHARED_NAMES)).toBe(holds);
		});
	}
});
