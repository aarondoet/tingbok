import { describe, expect, it, vi } from "vitest";
import type { CurrentGroups } from "../auth/groups.ts";
import type { Database } from "../db/client.ts";
import type { Policy } from "../permissions/policy.ts";
import { typeReaderOf } from "./readable.ts";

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

/** A policy that lets the given actors read the internal parts of the given types only. */
function policyAllowing(allowed: string[]) {
	const can = vi.fn(
		(_actor: unknown, _permission: string, resource?: { id: string }) =>
			resource !== undefined && allowed.includes(resource.id),
	);
	return {
		can,
		policy: (async () => ({ can })) as unknown as () => Promise<Policy>,
	};
}

function groupsOf(current: CurrentGroups) {
	return { current: vi.fn(async () => current) };
}

describe("typeReaderOf", () => {
	it("lists the types a user may read internally, ordered by the query, with the user's groups", async () => {
		const { findMany, database } = databaseWith();
		const { can, policy } = policyAllowing(["t-board"]);
		const groups = new Set(["staff"]);
		const reader = typeReaderOf({
			database,
			groups: groupsOf({ kind: "groups", groups }),
			policy,
		});

		await expect(
			reader.readableBy({ kind: "user", id: "u-1" }),
		).resolves.toEqual([{ id: "t-board", name: "Board", shortName: "bd" }]);
		expect(findMany).toHaveBeenCalledWith({
			columns: { id: true, name: true, shortName: true, recurrence: true },
			orderBy: { name: "asc", id: "asc" },
		});
		expect(can).toHaveBeenCalledWith(
			{ kind: "user", id: "u-1", groups },
			"core:protocol.read-internal",
			{ kind: "type", id: "t-board" },
		);
	});

	it("lists the types whose public protocols a user may read when asked for the public level", async () => {
		const { database } = databaseWith();
		const { can, policy } = policyAllowing(["t-staff"]);
		const reader = typeReaderOf({
			database,
			groups: groupsOf({ kind: "groups", groups: new Set(["staff"]) }),
			policy,
		});
		await expect(
			reader.readableBy({ kind: "user", id: "u-1" }, { level: "public" }),
		).resolves.toEqual([{ id: "t-staff", name: "Staff", shortName: "st" }]);
		expect(can).toHaveBeenCalledWith(
			expect.objectContaining({ id: "u-1" }),
			"core:protocol.read",
			{ kind: "type", id: "t-staff" },
		);
	});

	it("shows every type to the system actor, which is not subject to groups", async () => {
		const { database } = databaseWith();
		const { can, policy } = policyAllowing(["t-board", "t-staff"]);
		const reader = typeReaderOf({
			database,
			groups: groupsOf({ kind: "ended", reason: "expired" }),
			policy,
		});
		await expect(reader.readableBy({ kind: "system" })).resolves.toHaveLength(
			2,
		);
		expect(can).toHaveBeenCalledWith(
			{ kind: "system" },
			"core:protocol.read-internal",
			{
				kind: "type",
				id: "t-staff",
			},
		);
	});

	it("lists nothing for a user whose session has ended, without asking the policy", async () => {
		const { findMany, database } = databaseWith();
		const { can, policy } = policyAllowing(["t-board"]);
		const reader = typeReaderOf({
			database,
			groups: groupsOf({ kind: "ended", reason: "rejected" }),
			policy,
		});
		await expect(
			reader.readableBy({ kind: "user", id: "u-1" }),
		).resolves.toEqual([]);
		expect(findMany).not.toHaveBeenCalled();
		expect(can).not.toHaveBeenCalled();
	});

	it("lists nothing for a user without an id, a token or an anonymous caller", async () => {
		const { findMany, database } = databaseWith();
		const groups = groupsOf({ kind: "groups", groups: new Set<string>() });
		const reader = typeReaderOf({
			database,
			groups,
			policy: policyAllowing([]).policy,
		});
		await expect(reader.readableBy({ kind: "user" })).resolves.toEqual([]);
		await expect(
			reader.readableBy({ kind: "token", id: "tok" }),
		).resolves.toEqual([]);
		await expect(reader.readableBy({ kind: "anonymous" })).resolves.toEqual([]);
		expect(groups.current).not.toHaveBeenCalled();
		expect(findMany).not.toHaveBeenCalled();
	});
});
