import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { protocolRefById, resourceRefsOf, typeRefById } from "./resources.ts";

const database = await useTestDatabase();
const config = configFor(database);
const { db, close } = connect(dbConnectionOptions(config.db), 2);
afterAll(close);
await migrateDatabase(config.db);

// raw-sql: a meeting type and a protocol for the loaders to find.
const [board] = await database.sql`
	INSERT INTO meeting_type (name, short_name, anonymous_read) VALUES ('Board', 'BM', true) RETURNING id`;
const boardId = board!.id as string;
const [protocol] = await database.sql`
	INSERT INTO protocol (slug, type_id, status) VALUES ('bm-2026-12-01', ${boardId}, 'planned') RETURNING id`;
const protocolId = protocol!.id as string;
const MISSING = "00000000-0000-4000-8000-000000000000";

describe("typeRefById", () => {
	it("gives the policy the meeting type, and nothing for a missing or malformed id", async () => {
		expect(await typeRefById(db, boardId)).toEqual({
			kind: "type",
			id: boardId,
		});
		expect(await typeRefById(db, MISSING)).toBeUndefined();
		expect(await typeRefById(db, "not-a-uuid")).toBeUndefined();
	});
});

describe("protocolRefById", () => {
	it("gives the policy the protocol, and nothing for a missing or malformed id", async () => {
		expect(await protocolRefById(db, protocolId)).toEqual({
			kind: "protocol",
			id: protocolId,
			typeId: boardId,
			published: false,
		});
		expect(await protocolRefById(db, MISSING)).toBeUndefined();
		expect(await protocolRefById(db, "not-a-uuid")).toBeUndefined();
	});
});

describe("resourceRefsOf", () => {
	it("loads the protocol and the meeting type a plugin action names, on the database", async () => {
		const refs = resourceRefsOf(() => db);
		expect(await refs.protocolRef(protocolId)).toMatchObject({
			kind: "protocol",
			id: protocolId,
		});
		expect(await refs.protocolRef(MISSING)).toBeUndefined();
		expect(await refs.meetingTypeRef(boardId)).toEqual({
			kind: "type",
			id: boardId,
		});
		expect(await refs.meetingTypeRef(MISSING)).toBeUndefined();
	});
});
