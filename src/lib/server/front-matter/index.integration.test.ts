import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { startBus, stopBus } from "#lib/server/bus/index.ts";
import { db, startDatabase, stopDatabase } from "#lib/server/db/index.ts";
import { migrateDatabase } from "#lib/server/db/migrate.ts";
import { meetingType } from "#lib/server/db/schema/index.ts";
import { validateFrontMatter } from "#lib/syntax/fences.ts";
import { frontMatterSchemas } from "./index.ts";

const database = await useTestDatabase();
const config = configFor(database);
const silent = {
	info: () => {},
	warn: () => {},
	error: () => {},
	fatal: () => {},
};

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	await db()
		.insert(meetingType)
		.values({
			name: "Schema board",
			shortName: "Schemab",
			fields: [
				{
					key: "room",
					kind: "text",
					required: true,
					label: { en: "Room" },
				},
			],
		});
});
afterAll(async () => {
	await stopBus();
	await stopDatabase();
});

describe("the server's front-matter schemas", () => {
	it("compiles the stored fields of a meeting type into the schema its protocols are checked with", async () => {
		const schema = await frontMatterSchemas().schemaFor("Schemab");
		const missing = validateFrontMatter(schema, { date: "2027-03-01" });
		expect(missing.ok).toBe(false);
		if (missing.ok) throw new Error("the required field is missing");
		expect(missing.fields).toContain("room");
	});

	it("rejects a short name that no meeting type has", async () => {
		await expect(frontMatterSchemas().schemaFor("Nope")).rejects.toThrow(
			"No meeting type with the short name Nope",
		);
	});
});
