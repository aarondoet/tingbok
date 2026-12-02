import * as v from "valibot";
import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "./client.ts";
import {
	defineInstanceSetting,
	InstanceSettingError,
	readInstanceSetting,
	writeInstanceSetting,
} from "./instance-settings.ts";
import { migrateDatabase } from "./migrate.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
afterAll(close);

const site = defineInstanceSetting(
	"site",
	v.object({ name: v.pipe(v.string(), v.trim(), v.minLength(1)) }),
	{ name: "Tingbok" },
);
const at = (iso: string) => Temporal.Instant.from(iso);

describe("instance settings", () => {
	it("reads the fallback with version 0 while nothing is stored", async () => {
		expect(await readInstanceSetting(db, site)).toEqual({
			value: { name: "Tingbok" },
			version: 0,
		});
	});

	it("stores the validated value and raises the version on every write", async () => {
		const now = at("2026-03-29T01:30:00Z");
		expect(
			await writeInstanceSetting(db, site, { name: "  Board  " }, { now }),
		).toEqual({ ok: true, version: 1 });
		expect(await readInstanceSetting(db, site)).toEqual({
			value: { name: "Board" },
			version: 1,
		});
		expect(await writeInstanceSetting(db, site, { name: "Council" })).toEqual({
			ok: true,
			version: 2,
		});
		const row = await db.query.instanceSetting.findFirst({
			where: { key: "site" },
		});
		expect(row!.updatedAt.epochMilliseconds).toBeGreaterThan(
			now.epochMilliseconds,
		);
	});

	it("rejects an invalid value and stores nothing", async () => {
		await expect(
			writeInstanceSetting(db, site, { name: " " }),
		).rejects.toBeInstanceOf(v.ValiError);
		expect((await readInstanceSetting(db, site)).value).toEqual({
			name: "Council",
		});
	});

	it("compare-and-set: writes only over the expected version", async () => {
		const { version } = await readInstanceSetting(db, site);
		expect(
			await writeInstanceSetting(
				db,
				site,
				{ name: "Mine" },
				{ expectedVersion: version },
			),
		).toEqual({ ok: true, version: version + 1 });
		expect(
			await writeInstanceSetting(
				db,
				site,
				{ name: "Stale" },
				{ expectedVersion: version },
			),
		).toEqual({ ok: false, version: version + 1 });
		expect((await readInstanceSetting(db, site)).value).toEqual({
			name: "Mine",
		});
	});

	it("compare-and-set: version 0 creates only when nothing is stored", async () => {
		const fresh = defineInstanceSetting("fresh", v.number(), 0);
		const [first, second] = await Promise.all([
			writeInstanceSetting(db, fresh, 1, { expectedVersion: 0 }),
			writeInstanceSetting(db, fresh, 2, { expectedVersion: 0 }),
		]);
		expect([first, second]).toContainEqual({ ok: true, version: 1 });
		expect([first, second]).toContainEqual({ ok: false, version: 1 });
		const other = defineInstanceSetting("other", v.number(), 0);
		expect(
			await writeInstanceSetting(db, other, 5, { expectedVersion: 3 }),
		).toEqual({ ok: false, version: 0 });
	});

	it("loses no increment under concurrent unconditional writes", async () => {
		const counter = defineInstanceSetting("counter", v.number(), 0);
		await Promise.all(
			Array.from({ length: 8 }, (_, i) => writeInstanceSetting(db, counter, i)),
		);
		expect((await readInstanceSetting(db, counter)).version).toBe(8);
	});

	it("works inside a transaction", async () => {
		const scoped = defineInstanceSetting("scoped", v.string(), "");
		await expect(
			db.transaction(async (tx) => {
				await writeInstanceSetting(tx, scoped, "x");
				expect((await readInstanceSetting(tx, scoped)).value).toBe("x");
				throw new Error("roll back");
			}),
		).rejects.toThrow("roll back");
		expect(await readInstanceSetting(db, scoped)).toEqual({
			value: "",
			version: 0,
		});
	});

	it("refuses a stored value that no longer matches the schema", async () => {
		// raw-sql: plants a value the schema rejects, as a hand edit would.
		await database.sql`INSERT INTO instance_setting (key, value) VALUES ('broken', '{"name": 3}')`;
		const broken = defineInstanceSetting("broken", site.schema, site.fallback);
		const error = await readInstanceSetting(db, broken).catch((e) => e);
		expect(error).toBeInstanceOf(InstanceSettingError);
		expect(error.key).toBe("broken");
		expect(error.message).toContain('The stored instance setting "broken"');
	});
});
