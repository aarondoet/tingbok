import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { db, startDatabase, stopDatabase } from "../db/index.ts";
import { group } from "../db/schema/groups.ts";
import { meetingType, meetingTypeAccess } from "../db/schema/meeting-types.ts";
import {
	permissionsOverview,
	startPermissions,
	stopPermissions,
} from "./index.ts";

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
await startDatabase(config, { log: { info: () => {}, fatal: () => {} } });
startPermissions(config);
afterAll(async () => {
	stopPermissions();
	await stopDatabase();
});

describe("the permissions overview's data", () => {
	it("knows the core permissions, the test fixture's and the unresolved implication", async () => {
		const overview = await permissionsOverview(db());
		const ids = overview.permissions.map((permission) => permission.id);
		expect(ids).toContain("core:permission.read");
		expect(ids).toContain("fixture:notes.read");
		const read = overview.permissions.find(
			(p) => p.id === "core:protocol.read",
		)!;
		expect(read.impliedBy.direct).toEqual(["core:protocol.read-internal"]);
		expect(read.impliedBy.effective).toEqual([
			"core:protocol.edit",
			"core:protocol.read-internal",
		]);
		expect(overview.warnings).toEqual([
			"fixture:notes implies fixture:notes.export from core:nothing.here, which is not registered. This implication grants nothing.",
		]);
	});

	it("knows the groups of the snapshot, the admin group and the access lists", async () => {
		const [type] = await db()
			.insert(meetingType)
			.values({ name: "Board", shortName: "BM" })
			.returning({ id: meetingType.id });
		await db()
			.insert(meetingTypeAccess)
			.values([
				{ typeId: type!.id, level: "public", groupName: "member" },
				{ typeId: type!.id, level: "manage", groupName: "chair" },
			]);
		await db()
			.insert(group)
			.values({
				name: "member",
				lastSeenAt: Temporal.Instant.from("2026-12-04T09:00:00Z"),
			});

		const overview = await permissionsOverview(db());
		const names = overview.groups.map((known) => known.name);
		expect(names).toEqual([...names].sort());
		expect(names).toEqual(expect.arrayContaining(["admin", "chair", "member"]));
		const member = overview.groups.find((known) => known.name === "member")!;
		expect(member.lastSeenAt?.toString()).toBe("2026-12-04T09:00:00Z");
		expect(member.uses).toEqual([
			`Access list of meeting type ${type!.id}: Public`,
		]);
		const chair = overview.groups.find((known) => known.name === "chair")!;
		expect(chair.lastSeenAt).toBeUndefined();
	});
});
