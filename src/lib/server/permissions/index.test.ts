import { afterEach, describe, expect, it, vi } from "vitest";
import type { I18nKey } from "#lib/i18n/runtime.ts";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { typeRef, user } from "../../../../tests/helpers/permissions.ts";
import type { Database } from "../db/client.ts";
import {
	invalidateTypeAccess,
	loadPolicy,
	permissionRegistry,
	rebuildPermissionRegistry,
	startPermissions,
	stopPermissions,
} from "./index.ts";
import { permissionCheck } from "./hook.ts";
import { PermissionRegistryError } from "./registry.ts";

const db = vi.hoisted(() => vi.fn());
vi.mock("../db/index.ts", () => ({ db }));

const label = (() => "label") as unknown as I18nKey;
const config = { auth: { groups: { adminGroup: "admins" } } } as Parameters<
	typeof startPermissions
>[0];

/** A database whose only meeting type `t` lists `board` as internal. */
function fakeDatabase(): {
	database: Database;
	findMany: ReturnType<typeof vi.fn>;
} {
	const findMany = vi.fn(async () => [
		{
			id: "t",
			anonymousRead: false,
			access: [{ level: "internal", groupName: "board" }],
		},
	]);
	return {
		database: { query: { meetingType: { findMany } } } as unknown as Database,
		findMany,
	};
}

afterEach(stopPermissions);

describe("the instance's permissions", () => {
	it("are unavailable before startPermissions()", () => {
		expect(() => permissionRegistry()).toThrow(
			"Permissions were used before startPermissions()",
		);
	});

	it("start with core's permissions and the pool's database by default", async () => {
		const { database, findMany } = fakeDatabase();
		db.mockReturnValue(database);
		startPermissions(config);
		expect(permissionRegistry().get("core:protocol.read")).toBeDefined();
		const policy = await loadPolicy();
		expect(findMany).toHaveBeenCalledWith({ with: { access: true } });
		expect(policy.isAdmin(user("admins"))).toBe(true);
		expect(policy.accessLevel(user("board"), typeRef("t"))).toBe("internal");
		expect(permissionCheck(user(), "core:protocol.read", undefined)).toBe(true);
	});

	it("cache the access lists until invalidated", async () => {
		const { database, findMany } = fakeDatabase();
		startPermissions(config, { database, clock: new FakeClock().now });
		await loadPolicy();
		await loadPolicy();
		expect(findMany).toHaveBeenCalledOnce();
		invalidateTypeAccess();
		await loadPolicy();
		expect(findMany).toHaveBeenCalledTimes(2);
	});

	it("rebuild with plugins, warning about unknown sources, and keep the registry on an error", async () => {
		const { database } = fakeDatabase();
		const warn = vi.fn();
		startPermissions(config, { database, log: { warn } });
		const rebuilt = rebuildPermissionRegistry([
			{
				owner: "builtin:people",
				permissions: [
					{
						id: "builtin:people.manage",
						scope: "global",
						rule: { anyType: "manage" },
						label,
						impliedBy: ["core:meeting-type.typo"],
					},
				],
			},
		]);
		expect(permissionRegistry()).toBe(rebuilt);
		expect(rebuilt.get("builtin:people.manage")).toBeDefined();
		expect(warn).toHaveBeenCalledWith(
			{
				owner: "builtin:people",
				target: "builtin:people.manage",
				source: "core:meeting-type.typo",
			},
			"A permission implication names a source that is not registered; it grants nothing",
		);
		expect(() =>
			rebuildPermissionRegistry([
				{
					owner: "builtin:todos",
					permissions: [
						{
							id: "builtin:todos.read",
							scope: "global",
							label,
							impliedBy: ["core:protocol.read"],
						},
					],
				},
			]),
		).toThrow(PermissionRegistryError);
		expect(permissionRegistry()).toBe(rebuilt);
		const policy = await loadPolicy();
		expect(policy.can(user("admins"), "builtin:people.manage")).toBe(true);
	});
});
