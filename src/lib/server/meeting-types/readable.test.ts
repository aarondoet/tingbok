import { describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { typeReaderOf } from "./readable.ts";

useLocale("en");

const rows = [
	{ id: "t-board", name: "Board", shortName: "bd", anonymousRead: true },
	{ id: "t-staff", name: "Staff", shortName: "st", anonymousRead: false },
];

/** A database whose meeting type rows are the fixture, and which records its queries. */
function databaseWith() {
	const findMany = vi.fn(async () =>
		rows.map(({ id, name, shortName }) => ({ id, name, shortName })),
	);
	return {
		findMany,
		database: () =>
			({ query: { meetingType: { findMany } } }) as unknown as Database,
	};
}

/** A policy that allows everything on the given types only. */
function policyAllowing(allowed: string[]) {
	const can = vi.fn(
		(
			_actor: unknown,
			_permission: string,
			resource: { id: string; typeId?: string },
		) => allowed.includes(resource.typeId ?? resource.id),
	);
	return {
		can,
		policy: (async () => ({ can })) as unknown as () => Promise<Policy>,
	};
}

const ANA: Actor = { kind: "user", id: "u-1", groups: new Set(["staff"]) };

describe("typeReaderOf", () => {
	it("lists the types the acting user may read internally, ordered by the query", async () => {
		const { findMany, database } = databaseWith();
		const { can, policy } = policyAllowing(["t-board"]);
		const reader = typeReaderOf({ database, actor: () => ANA, policy });

		await expect(reader.readable()).resolves.toEqual([
			{ id: "t-board", name: "Board", shortName: "bd" },
		]);
		expect(findMany).toHaveBeenCalledWith({
			columns: { id: true, name: true, shortName: true, recurrence: true },
			orderBy: { name: "asc", id: "asc" },
		});
		expect(can).toHaveBeenCalledWith(ANA, "core:protocol.read-internal", {
			kind: "type",
			id: "t-board",
		});
	});

	it("lists the types whose public protocols the acting user may read when asked for the public level", async () => {
		const { database } = databaseWith();
		const { can, policy } = policyAllowing(["t-staff"]);
		const reader = typeReaderOf({ database, actor: () => ANA, policy });
		await expect(reader.readable({ level: "public" })).resolves.toEqual([
			{ id: "t-staff", name: "Staff", shortName: "st" },
		]);
		expect(can).toHaveBeenCalledWith(ANA, "core:protocol.read", {
			kind: "type",
			id: "t-staff",
		});
	});

	it("asks for a visitor about published protocols, since they hold nothing on a type", async () => {
		const { database } = databaseWith();
		const { can, policy } = policyAllowing(["t-board"]);
		const visitor: Actor = { kind: "anonymous" };
		const reader = typeReaderOf({ database, actor: () => visitor, policy });
		await expect(reader.readable({ level: "public" })).resolves.toEqual([
			{ id: "t-board", name: "Board", shortName: "bd" },
		]);
		expect(can).toHaveBeenCalledWith(visitor, "core:protocol.read", {
			kind: "protocol",
			id: "",
			typeId: "t-board",
			published: true,
		});
	});

	it("shows every type to the system, whatever the policy knows", async () => {
		const { database } = databaseWith();
		const { policy } = policyAllowing([]);
		const reader = typeReaderOf({
			database,
			actor: () => ({ kind: "system" }),
			policy,
		});
		await expect(reader.readable()).resolves.toHaveLength(2);
	});

	it("tells nobody but the system who else may read a type", async () => {
		const { database } = databaseWith();
		const { policy } = policyAllowing(["t-board"]);
		const reader = typeReaderOf({ database, actor: () => ANA, policy });
		await expect(reader.readers("t-board")).rejects.toMatchObject({
			status: 403,
		});
	});
});
