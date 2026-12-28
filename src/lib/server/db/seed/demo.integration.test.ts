import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../../tests/helpers/postgres.ts";
import { parseRecurrence } from "@tingbok/plugin-sdk/recurrence";
import { Temporal } from "#lib/time/temporal.ts";
import { dbConnectionOptions } from "../../config.ts";
import { connect } from "../client.ts";
import { migrateDatabase } from "../migrate.ts";
import { demoSeed } from "./demo.ts";
import { runSeeds } from "./seed.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
afterAll(close);

const now = () => Temporal.Instant.from("2026-12-12T12:00:00Z");

async function slugs() {
	const rows = await db.query.protocol.findMany({ columns: { slug: true } });
	return rows.map((row) => row.slug).sort();
}

describe("the demo seed", () => {
	it("creates meeting types with access lists and protocols in every state, and is idempotent", async () => {
		await runSeeds(db, [demoSeed], { now });
		const first = await slugs();
		await runSeeds(db, [demoSeed], { now });
		expect(await slugs()).toEqual(first);

		const types = await db.query.meetingType.findMany({
			with: { protocols: true },
		});
		expect(types.map((type) => type.shortName).sort()).toEqual([
			"Board",
			"Edit",
			"SC",
		]);
		for (const type of types) {
			expect(() => parseRecurrence(type.recurrence!)).not.toThrow();
			expect(new Set(type.protocols.map((p) => p.status))).toEqual(
				new Set(["draft", "in-progress", "planned"]),
			);
		}
		expect(first).toContain("board-2026-12-12");
		const access = await db.query.meetingTypeAccess.findMany();
		expect(access.some((row) => row.level === "manage")).toBe(true);
	});
});
