import {
	beforeAll,
	afterAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import {
	connect,
	type Connection,
	type Database,
	type Transaction,
} from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { writeInstanceSetting } from "../db/instance-settings.ts";
import { instanceSetting, session, user } from "../db/schema/index.ts";
import { dateFromInstant } from "#lib/time/interop.ts";
import { Temporal } from "#lib/time/temporal.ts";
import {
	backgroundRefreshJobs,
	LAST_RUN_SETTING,
	REFRESH_JOB,
	SWEEP_CRON,
	SWEEP_JOB,
	sweep,
} from "./background-refresh.ts";
import type { EnqueueOptions, JobName } from "../jobs/types.ts";

const database = await useTestDatabase();
const clock = new FakeClock("2026-12-05T10:00:00Z");
const INTERVAL = Temporal.Duration.from({ seconds: 14_400 });
let a: Connection;
let b: Connection;

beforeAll(async () => {
	const config = configFor(database);
	await migrateDatabase(config.db);
	a = connect(dbConnectionOptions(config.db), 3);
	b = connect(dbConnectionOptions(config.db), 3);
});

afterAll(async () => {
	await a?.close();
	await b?.close();
});

beforeEach(async () => {
	// Users go first: their sessions go with them. The last run is forgotten.
	await a.db.delete(user);
	await a.db.delete(instanceSetting);
	clock.set("2026-12-05T10:00:00Z");
});

let counter = 0;

/** A user with `live` sessions that expire in 24 hours and `expired` ones that ended. */
async function addUser({ live = 1, expired = 0 } = {}) {
	const n = ++counter;
	const [row] = await a.db
		.insert(user)
		.values({ name: `User ${n}`, email: `u${n}@example.org`, locale: "en" })
		.returning();
	const sessions = [
		...Array.from({ length: live }, () => clock.now().add({ hours: 24 })),
		...Array.from({ length: expired }, () =>
			clock.now().subtract({ hours: 1 }),
		),
	];
	for (const [index, expiresAt] of sessions.entries()) {
		await a.db.insert(session).values({
			userId: row!.id,
			token: `token-${n}-${index}`,
			expiresAt: dateFromInstant(expiresAt),
		});
	}
	return row!.id;
}

/** An enqueue function that records its calls and gives every job an id. */
function recordingEnqueue() {
	const calls: { name: JobName; data: object; options: EnqueueOptions }[] = [];
	const enqueue = vi.fn(
		async (name: JobName, data: object, options: EnqueueOptions) => {
			calls.push({ name, data, options });
			return "job-id";
		},
	);
	return { enqueue, calls };
}

const sweepWith = (
	db: Connection["db"],
	enqueue: Parameters<typeof sweep>[0]["enqueue"],
) => sweep({ db, interval: INTERVAL, enqueue, clock: clock.now });

describe("the sweep", () => {
	it("records its first tick without a run, and enqueues one keyed job per user with an unexpired session one interval later", async () => {
		const first = await addUser({ live: 2 });
		const second = await addUser({ live: 1, expired: 1 });
		await addUser({ live: 0, expired: 1 });
		const { enqueue, calls } = recordingEnqueue();

		expect(await sweepWith(a.db, enqueue)).toEqual({ started: false });
		expect(enqueue).not.toHaveBeenCalled();
		expect(
			(
				await a.db.query.instanceSetting.findFirst({
					where: { key: LAST_RUN_SETTING.key },
				})
			)?.value,
		).toBe("2026-12-05T10:00:00Z");

		clock.advance({ seconds: 14_400 });
		expect(await sweepWith(a.db, enqueue)).toEqual({ started: true, users: 2 });

		const queued = calls.map(({ data }) => (data as { userId: string }).userId);
		expect(queued.sort()).toEqual([first, second].sort());
		expect(calls.every(({ name }) => name === REFRESH_JOB)).toBe(true);
		// Keyed by user, and inside the sweep's transaction: a user is queued at most once per run.
		expect(
			calls.every(
				({ data, options }) =>
					options.tx !== undefined &&
					options.singletonKey === (data as { userId: string }).userId,
			),
		).toBe(true);
		expect(
			(
				await a.db.query.instanceSetting.findFirst({
					where: { key: LAST_RUN_SETTING.key },
				})
			)?.value,
		).toBe("2026-12-05T14:00:00Z");
	});

	it("does nothing until the interval has passed since the last run, and then runs again", async () => {
		await addUser();
		const { enqueue } = recordingEnqueue();
		expect(await sweepWith(a.db, enqueue)).toEqual({ started: false });

		clock.advance({ seconds: 14_400 });
		expect(await sweepWith(a.db, enqueue)).toEqual({ started: true, users: 1 });

		clock.advance({ seconds: 14_399 });
		expect(await sweepWith(a.db, enqueue)).toEqual({ started: false });
		expect(enqueue).toHaveBeenCalledTimes(1);

		clock.advance({ seconds: 1 });
		expect(await sweepWith(a.db, enqueue)).toEqual({ started: true, users: 1 });
		expect(enqueue).toHaveBeenCalledTimes(2);
	});

	it("starts exactly one run when two instances tick at the same moment, first tick and later ones alike", async () => {
		await addUser({ live: 1 });
		await addUser({ live: 1 });
		const first = recordingEnqueue();
		const firstTicks = await Promise.all([
			sweepWith(a.db, first.enqueue),
			sweepWith(b.db, first.enqueue),
		]);
		expect(firstTicks).toEqual([{ started: false }, { started: false }]);

		clock.advance({ seconds: 14_400 });
		const second = recordingEnqueue();
		const results = await Promise.all([
			sweepWith(a.db, second.enqueue),
			sweepWith(b.db, second.enqueue),
		]);
		expect(results.filter((result) => result.started)).toHaveLength(1);
		expect(second.enqueue).toHaveBeenCalledTimes(2);
	});

	it("starts nothing when another write lands between the sweep's read and its compare-and-set", async () => {
		await addUser();
		const { enqueue } = recordingEnqueue();
		await sweepWith(a.db, enqueue);
		clock.advance({ seconds: 14_400 });

		// The race is forced, not timed: right after the sweep reads the setting, another connection
		// commits a new run start. The sweep's update then matches no row.
		let raced = false;
		const racingDb = {
			transaction: (run: (tx: Transaction) => Promise<unknown>) =>
				a.db.transaction((tx) => {
					const instanceSettings = tx.query.instanceSetting;
					const query = {
						...tx.query,
						instanceSetting: {
							findFirst: async (
								args: Parameters<typeof instanceSettings.findFirst>[0],
							) => {
								const row = await instanceSettings.findFirst(args);
								if (!raced) {
									raced = true;
									await writeInstanceSetting(
										b.db,
										LAST_RUN_SETTING,
										"2026-12-05T13:59:00Z",
										{ expectedVersion: row!.version, now: clock.now() },
									);
								}
								return row;
							},
						},
					};
					const racingTx = new Proxy(tx, {
						get: (target, property) =>
							property === "query"
								? query
								: Reflect.get(target, property, target),
					});
					return run(racingTx);
				}),
		} as unknown as Database;

		expect(
			await sweep({
				db: racingDb,
				interval: INTERVAL,
				enqueue,
				clock: clock.now,
			}),
		).toEqual({ started: false });
		expect(raced).toBe(true);
		expect(enqueue).toHaveBeenCalledTimes(0);
		expect(
			(
				await a.db.query.instanceSetting.findFirst({
					where: { key: LAST_RUN_SETTING.key },
				})
			)?.value,
		).toBe("2026-12-05T13:59:00Z");
	});

	it("starts nothing when the enqueue fails, so the next tick starts the run", async () => {
		await addUser();
		const { enqueue } = recordingEnqueue();
		await sweepWith(a.db, enqueue);
		clock.advance({ seconds: 14_400 });

		const failing = vi.fn(async () => {
			throw new Error("queue unavailable");
		});
		await expect(sweepWith(a.db, failing)).rejects.toThrow("queue unavailable");

		expect(await sweepWith(a.db, enqueue)).toEqual({ started: true, users: 1 });
	});

	it("starts a run without users when no session is unexpired", async () => {
		await addUser({ live: 0, expired: 2 });
		const { enqueue } = recordingEnqueue();
		await sweepWith(a.db, enqueue);
		clock.advance({ seconds: 14_400 });
		expect(await sweepWith(a.db, enqueue)).toEqual({ started: true, users: 0 });
		expect(enqueue).not.toHaveBeenCalled();
	});
});

describe("the job definitions", () => {
	it("register the sweep on its cron schedule and the per-user refresh as a keyed, parallel job", async () => {
		const [sweepJob, refreshJob] = await backgroundRefreshJobs({
			db: () => a.db,
			interval: INTERVAL,
			jobs: () => ({ enqueue: vi.fn(async () => null) }),
			auth: () => ({ groups: { backgroundRefresh: vi.fn() } }),
		});
		expect(sweepJob).toMatchObject({
			name: SWEEP_JOB,
			schedule: { cron: SWEEP_CRON },
		});
		expect(refreshJob).toMatchObject({
			name: REFRESH_JOB,
			keyed: true,
			concurrency: 4,
		});
	});

	it("runs the sweep through the instance's database and queue", async () => {
		const enqueue = vi.fn(async () => "id");
		await addUser();
		const [sweepJob] = await backgroundRefreshJobs({
			db: () => a.db,
			interval: INTERVAL,
			jobs: () => ({ enqueue }),
			auth: () => ({ groups: { backgroundRefresh: vi.fn() } }),
			clock: clock.now,
		});
		await sweepJob!.handler({}, { id: "first", attempt: 0 });
		expect(enqueue).not.toHaveBeenCalled();
		clock.advance({ seconds: 14_400 });
		await sweepJob!.handler({}, { id: "run", attempt: 0 });
		expect(enqueue).toHaveBeenCalledWith(
			REFRESH_JOB,
			expect.objectContaining({ userId: expect.any(String) }),
			expect.objectContaining({ singletonKey: expect.any(String) }),
		);
	});

	it("uses the system clock when no clock is injected", async () => {
		const enqueue = vi.fn(async () => "id");
		const [sweepJob] = await backgroundRefreshJobs({
			db: () => a.db,
			interval: INTERVAL,
			jobs: () => ({ enqueue }),
			auth: () => ({ groups: { backgroundRefresh: vi.fn() } }),
		});
		// The first tick only starts the clock: nothing is queued, and the run's start is recorded.
		await sweepJob!.handler({}, { id: "first", attempt: 0 });
		expect(enqueue).not.toHaveBeenCalled();
		const recorded = await a.db.query.instanceSetting.findFirst({
			where: { key: LAST_RUN_SETTING.key },
		});
		expect(
			Temporal.Instant.from(recorded!.value as string).epochMilliseconds,
		).toBeGreaterThan(clock.now().epochMilliseconds - 60_000);
	});

	it("refreshes the user of a per-user job through the instance's authentication", async () => {
		const backgroundRefresh = vi.fn(async () => {});
		const [, refreshJob] = await backgroundRefreshJobs({
			db: () => a.db,
			interval: INTERVAL,
			jobs: () => ({ enqueue: vi.fn(async () => null) }),
			auth: () => ({ groups: { backgroundRefresh } }),
		});
		await refreshJob!.handler({ userId: "user-7" }, { id: "job", attempt: 0 });
		expect(backgroundRefresh).toHaveBeenCalledWith("user-7");
	});
});
