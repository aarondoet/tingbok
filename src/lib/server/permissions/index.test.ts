import { afterEach, describe, expect, it, vi } from "vitest";
import type { I18nKey } from "#lib/i18n/runtime.ts";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { typeRef, user } from "../../../../tests/helpers/permissions.ts";
import type { Bus, BusMessage } from "../bus/index.ts";
import type { Database, Transaction } from "../db/client.ts";
import {
	invalidateTypeAccess,
	loadPolicy,
	TYPE_ACCESS_TOPIC,
	permissionRegistry,
	rebuildPermissionRegistry,
	startPermissions,
	stopPermissions,
} from "./index.ts";
import { permissionCheck } from "./hook.ts";
import { PermissionRegistryError } from "@tingbok/plugin-sdk/runtime";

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
		await invalidateTypeAccess({} as Transaction);
		await loadPolicy();
		expect(findMany).toHaveBeenCalledTimes(2);
	});

	describe("with a bus", () => {
		function fakeBus() {
			const subscribers = new Set<(message: BusMessage) => void>();
			const resyncs = new Set<() => void>();
			const publish = vi.fn(async () => {});
			const bus = {
				publish,
				subscribe: (_channel: string, handler: (m: BusMessage) => void) => {
					subscribers.add(handler);
					return () => void subscribers.delete(handler);
				},
				onResync: (handler: () => void) => {
					resyncs.add(handler);
					return () => void resyncs.delete(handler);
				},
			} as unknown as Bus;
			const message = (payload: string) =>
				subscribers.forEach((h) =>
					h({ channel: "cache", payload, origin: "other", own: false }),
				);
			return { bus, publish, message, resyncs, subscribers };
		}

		it("drops the cached lists on the topic's message and on a resync, but not on other topics", async () => {
			const { database, findMany } = fakeDatabase();
			const { bus, message, resyncs } = fakeBus();
			startPermissions(config, { database, clock: new FakeClock().now, bus });
			await loadPolicy();
			message("settings");
			await loadPolicy();
			expect(findMany).toHaveBeenCalledOnce();
			message(TYPE_ACCESS_TOPIC);
			await loadPolicy();
			expect(findMany).toHaveBeenCalledTimes(2);
			resyncs.forEach((resync) => resync());
			await loadPolicy();
			expect(findMany).toHaveBeenCalledTimes(3);
		});

		it("publishes the topic in the writer's transaction, and stops listening when stopped", async () => {
			const { database } = fakeDatabase();
			const { bus, publish, subscribers, resyncs } = fakeBus();
			startPermissions(config, { database, bus });
			const tx = {} as Transaction;
			await invalidateTypeAccess(tx);
			expect(publish).toHaveBeenCalledWith(tx, "cache", TYPE_ACCESS_TOPIC);
			stopPermissions();
			expect(subscribers.size + resyncs.size).toBe(0);
		});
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
