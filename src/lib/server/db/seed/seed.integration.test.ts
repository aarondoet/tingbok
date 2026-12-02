import * as v from "valibot";
import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../../tests/helpers/postgres.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { dbConnectionOptions } from "../../config.ts";
import { connect } from "../client.ts";
import {
	defineInstanceSetting,
	readInstanceSetting,
	writeInstanceSetting,
} from "../instance-settings.ts";
import { migrateDatabase } from "../migrate.ts";
import { uuidv7Instant } from "../uuid.ts";
import { defineSeed, runSeeds, type SeedContext } from "./seed.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
afterAll(close);

const demo = defineInstanceSetting(
	"demo",
	v.object({ id: v.string(), pick: v.number() }),
	{ id: "", pick: -1 },
);
const now = () => Temporal.Instant.from("2026-10-25T01:30:00Z");

/** Idempotent: writes only when nothing is stored yet. */
const demoSeed = defineSeed({
	name: "demo",
	run: async ({ tx, random, uuid }) => {
		await writeInstanceSetting(
			tx,
			demo,
			{ id: uuid(), pick: Math.floor(random() * 1000) },
			{ expectedVersion: 0 },
		);
	},
});

describe("runSeeds", () => {
	it("runs nothing for an empty list", async () => {
		expect(await runSeeds(db, [])).toEqual([]);
	});

	it("runs the seeds in order and returns their names", async () => {
		const order: string[] = [];
		const step = (name: string) =>
			defineSeed({
				name,
				run: async (context) => {
					expect(context.now()).toBeInstanceOf(Temporal.Instant);
					order.push(name);
				},
			});
		expect(await runSeeds(db, [step("a"), step("b")])).toEqual(["a", "b"]);
		expect(order).toEqual(["a", "b"]);
	});

	it("gives each seed a clock and reproducible randomness and UUIDs", async () => {
		const contexts: SeedContext[] = [];
		const capture = defineSeed({
			name: "capture",
			run: async (context) => void contexts.push(context),
		});
		await runSeeds(db, [capture], { seed: 5, now });
		await runSeeds(db, [capture], { seed: 5, now });
		await runSeeds(db, [capture], { seed: 6, now });
		const [first, again, other] = contexts.map((context) => ({
			n: context.random(),
			id: context.uuid(),
		}));
		expect(first).toEqual(again);
		expect(first).not.toEqual(other);
		expect(uuidv7Instant(first!.id)).toEqual(now());
		expect(contexts[0]!.now()).toEqual(now());
	});

	it("leaves an idempotent seed's data alone on a second run", async () => {
		await runSeeds(db, [demoSeed], { seed: 3, now });
		const first = await readInstanceSetting(db, demo);
		await runSeeds(db, [demoSeed], { seed: 4, now });
		expect(await readInstanceSetting(db, demo)).toEqual(first);
		expect(first.version).toBe(1);
	});

	it("changes nothing when a seed fails", async () => {
		const partial = defineInstanceSetting("partial", v.number(), 0);
		const writes = defineSeed({
			name: "writes",
			run: async ({ tx }) => void (await writeInstanceSetting(tx, partial, 1)),
		});
		const fails = defineSeed({
			name: "fails",
			run: async () => {
				throw new Error("boom");
			},
		});
		await expect(runSeeds(db, [writes, fails])).rejects.toThrow("boom");
		expect((await readInstanceSetting(db, partial)).version).toBe(0);
	});

	it("refuses two seeds with one name", async () => {
		await expect(runSeeds(db, [demoSeed, demoSeed])).rejects.toThrow(
			'Two seeds are named "demo"',
		);
	});

	it("lets concurrent runs take turns", async () => {
		const active: number[] = [];
		let peak = 0;
		const slow = defineSeed({
			name: "slow",
			run: async () => {
				active.push(1);
				peak = Math.max(peak, active.length);
				await new Promise((wake) => setTimeout(wake, 100));
				active.pop();
			},
		});
		await Promise.all([runSeeds(db, [slow]), runSeeds(db, [slow])]);
		expect(peak).toBe(1);
	});
});
