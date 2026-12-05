/**
 * The background refresh of the groups (SPEC §10.1, P2-16): every user with an unexpired session
 * has their groups refreshed at the provider once per `GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS`,
 * even while idle, so a short provider outage ends no session.
 *
 * Two queue jobs do it. The sweep is a cron job that ticks every minute; it starts a run only when
 * the interval has passed since the last run. A run records its start with a compare-and-set on an
 * instance setting and enqueues one keyed job per user with an unexpired session, in the same
 * transaction. Instances that tick at the same time therefore start one run between them, and a
 * run that fails to enqueue starts none. Each user job calls `groups.backgroundRefresh`, which
 * refreshes only a snapshot that is due. Delivery is at least once; the refresh is idempotent
 * because it is claimed by a lease (groups.ts).
 */
import { gt } from "drizzle-orm";
import * as v from "valibot";
import { getTimezone } from "#lib/time/timezone.ts";
import { dateFromInstant } from "#lib/time/interop.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { Database, Transaction } from "../db/client.ts";
import {
	defineInstanceSetting,
	readInstanceSetting,
	writeInstanceSetting,
} from "../db/instance-settings.ts";
import { session } from "../db/schema/index.ts";
import type { Groups } from "./groups.ts";
import type {
	EnqueueOptions,
	Jobs,
	JobDefinition,
	JobName,
} from "../jobs/types.ts";

/** The sweep: starts a run when one is due. Named by the namespace and job, as every job is. */
export const SWEEP_JOB: JobName = "core:auth/groups-sweep";

/** One user's background refresh, keyed by the user so one user is queued at most once. */
export const REFRESH_JOB: JobName = "core:auth/groups-refresh";

/**
 * The sweep ticks every minute. A tick that finds no run due does nothing but read the setting,
 * so the interval does not have to be a cron expression.
 */
export const SWEEP_CRON = "* * * * *";

/** When the last run started, as an ISO instant; null before the first run. */
export const LAST_RUN_SETTING = defineInstanceSetting<string | null>(
	"auth.groups.background_refresh_started_at",
	v.nullable(v.string()),
	null,
);

/** The enqueue function of the job queue, as the sweep uses it. */
export type Enqueue = (
	name: JobName,
	data: object,
	options: EnqueueOptions,
) => Promise<string | null>;

export type SweepOptions = {
	db: Database;
	interval: Temporal.Duration;
	enqueue: Enqueue;
	clock: () => Temporal.Instant;
};

export type SweepResult =
	/** No run is due, or another instance started this one. */
	| { started: false }
	/** A run started; one job per user with an unexpired session was enqueued. */
	| { started: true; users: number };

/** Starts a run if the interval has passed since the last one (compare-and-set on the setting). */
export async function sweep({
	db,
	interval,
	enqueue,
	clock,
}: SweepOptions): Promise<SweepResult> {
	const now = clock();
	return db.transaction(async (tx: Transaction): Promise<SweepResult> => {
		const { value, version } = await readInstanceSetting(tx, LAST_RUN_SETTING);
		if (
			value !== null &&
			Temporal.Instant.compare(
				Temporal.Instant.from(value).add(interval),
				now,
			) > 0
		) {
			return { started: false };
		}
		const written = await writeInstanceSetting(
			tx,
			LAST_RUN_SETTING,
			now.toString(),
			{ expectedVersion: version, now },
		);
		if (!written.ok) return { started: false };
		// The first tick only starts the clock: the first run comes one interval later.
		if (value === null) return { started: false };

		const users = await tx
			.selectDistinct({ userId: session.userId })
			.from(session)
			.where(gt(session.expiresAt, dateFromInstant(now)));
		for (const { userId } of users) {
			await enqueue(REFRESH_JOB, { userId }, { tx, singletonKey: userId });
		}
		return { started: true, users: users.length };
	});
}

export type BackgroundRefreshOptions = {
	/** The app's pool, read when a job runs (the sweep's transaction). */
	db: () => Database;
	interval: Temporal.Duration;
	/** The instance's job queue, read when a job runs. */
	jobs: () => Pick<Jobs, "enqueue">;
	/** The instance's authentication, read when a job runs. */
	auth: () => { groups: Pick<Groups, "backgroundRefresh"> };
	/** The current instant (the system clock by default; tests inject theirs). */
	clock?: () => Temporal.Instant;
};

/** The two jobs of the background refresh, to register with the queue. */
export async function backgroundRefreshJobs({
	db,
	interval,
	jobs,
	auth,
	clock = () => Temporal.Now.instant(),
}: BackgroundRefreshOptions): Promise<JobDefinition[]> {
	const enqueue: Enqueue = (name, data, options) =>
		jobs().enqueue(name, data, options);
	const sweepJob: JobDefinition = {
		name: SWEEP_JOB,
		retry: { limit: 2, delaySeconds: 30, backoff: false },
		handler: async () => {
			await sweep({ db: db(), interval, enqueue, clock });
		},
		schedule: { cron: SWEEP_CRON, tz: await getTimezone() },
	};
	const refreshJob: JobDefinition = {
		name: REFRESH_JOB,
		keyed: true,
		// Several users at a time: a provider that does not answer holds each for up to its timeout.
		concurrency: 4,
		retry: {
			limit: 3,
			delaySeconds: 60,
			backoff: true,
			maxDelaySeconds: 3600,
		},
		handler: async (data) => {
			const { userId } = data as { userId: string };
			await auth().groups.backgroundRefresh(userId);
		},
	};
	return [sweepJob, refreshJob];
}
