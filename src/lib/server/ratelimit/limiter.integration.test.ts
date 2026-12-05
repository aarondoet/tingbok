/**
 * The core rate limiter against PostgreSQL (SPEC §10.2). Two connection pools stand for two
 * instances: they share nothing but the database, so the count must hold across them.
 */
import { afterAll, describe, expect, it } from "vitest";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import {
	cleanupRateLimits,
	consumeRateLimit,
	MAX_WINDOW_SECONDS,
} from "./limiter.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const instanceA = connect(dbConnectionOptions(config.db), 8);
const instanceB = connect(dbConnectionOptions(config.db), 8);
afterAll(async () => {
	await instanceA.close();
	await instanceB.close();
});

const START = "2026-01-05T09:00:00Z";

describe("consumeRateLimit", () => {
	it("holds the limit across two instances under concurrent requests", async () => {
		const clock = new FakeClock(START);
		const rule = { key: "api:shared", limit: 5, windowSeconds: 3600 };
		const requests = Array.from({ length: 20 }, (_, i) =>
			consumeRateLimit(rule, {
				database: i % 2 === 0 ? instanceA.db : instanceB.db,
				clock: clock.now,
			}),
		);
		const decisions = await Promise.all(requests);
		expect(decisions.filter((d) => d.allowed)).toHaveLength(5);
		// Every count from 1 to 20 was handed out exactly once: no increment was lost.
		expect(decisions.map((d) => d.count).sort((a, b) => a - b)).toEqual(
			Array.from({ length: 20 }, (_, i) => i + 1),
		);
	});

	it("counts each window separately and reports when it resets", async () => {
		const clock = new FakeClock(START);
		const rule = { key: "api:windows", limit: 2, windowSeconds: 60 };
		const deps = { database: instanceA.db, clock: clock.now };

		const first = await consumeRateLimit(rule, deps);
		expect(first).toMatchObject({ allowed: true, count: 1, remaining: 1 });
		expect(first.resetAt.toString()).toBe("2026-01-05T09:01:00Z");

		await consumeRateLimit(rule, deps);
		const rejected = await consumeRateLimit(rule, deps);
		expect(rejected).toMatchObject({
			allowed: false,
			count: 3,
			remaining: 0,
			limit: 2,
		});

		// 20 seconds before the window ends: the retry is 20 seconds away.
		clock.advance({ seconds: 30 });
		expect((await consumeRateLimit(rule, deps)).retryAfterSeconds).toBe(30);

		// The next window starts at 1 again, on any instance.
		clock.advance({ seconds: 30 });
		const next = await consumeRateLimit(rule, {
			database: instanceB.db,
			clock: clock.now,
		});
		expect(next).toMatchObject({ allowed: true, count: 1, remaining: 1 });
		expect(next.resetAt.toString()).toBe("2026-01-05T09:02:00Z");
	});

	it("keeps keys apart", async () => {
		const clock = new FakeClock(START);
		const deps = { database: instanceA.db, clock: clock.now };
		await consumeRateLimit({ key: "api:a", limit: 1, windowSeconds: 60 }, deps);
		const other = await consumeRateLimit(
			{ key: "api:b", limit: 1, windowSeconds: 60 },
			deps,
		);
		expect(other).toMatchObject({ allowed: true, count: 1 });
	});

	it("rejects an invalid rule without writing a row", async () => {
		const clock = new FakeClock(START);
		await expect(
			consumeRateLimit(
				{ key: "api:bad", limit: 1, windowSeconds: MAX_WINDOW_SECONDS + 1 },
				{ database: instanceA.db, clock: clock.now },
			),
		).rejects.toBeInstanceOf(RangeError);
		const rows = await instanceA.db.query.rateLimitBucket.findMany({
			where: { key: "api:bad" },
		});
		expect(rows).toEqual([]);
	});
});

describe("cleanupRateLimits", () => {
	it("keeps the open windows and deletes only the rows whose window has ended", async () => {
		const clock = new FakeClock(START);
		const deps = { database: instanceA.db, clock: clock.now };
		await consumeRateLimit(
			{ key: "cleanup:old", limit: 9, windowSeconds: 60 },
			deps,
		);
		// A day-long window opened at midnight is still open at 11:00 and must survive the cleanup.
		await consumeRateLimit(
			{ key: "cleanup:day", limit: 9, windowSeconds: MAX_WINDOW_SECONDS },
			deps,
		);

		clock.advance({ hours: 2 });
		expect(
			await cleanupRateLimits({ database: instanceB.db, clock: clock.now }),
		).toBe(0);
		const keysAtEleven = (
			await instanceA.db.query.rateLimitBucket.findMany()
		).map((r) => r.key);
		expect(keysAtEleven).toEqual(
			expect.arrayContaining(["cleanup:old", "cleanup:day"]),
		);

		// The next morning both windows have ended; a fresh key is open and survives.
		clock.advance({ hours: 22, minutes: 30 });
		await consumeRateLimit(
			{ key: "cleanup:fresh", limit: 9, windowSeconds: 60 },
			deps,
		);
		// The rows of the earlier tests in this database are older than a day too: all but the fresh one go.
		const before = await instanceA.db.query.rateLimitBucket.findMany();
		expect(
			await cleanupRateLimits({ database: instanceB.db, clock: clock.now }),
		).toBe(before.length - 1);
		const keys = (await instanceA.db.query.rateLimitBucket.findMany()).map(
			(r) => r.key,
		);
		expect(keys).toEqual(["cleanup:fresh"]);
	});
});

describe("the table", () => {
	it("is unlogged, so a crash only resets the counts", async () => {
		// raw-sql: reads the table's persistence flag from the catalogue, which the query builder cannot express.
		const [row] = await database.sql`
			SELECT relpersistence FROM pg_class WHERE relname = 'rate_limit_bucket'
		`;
		expect(row!.relpersistence).toBe("u");
	});
});
