/*
 * The data of the events whose change carried only ids (a status change, an agenda lock): the facts
 * are read from the database, so the receiver gets the label and the date of the protocol.
 */
import { NO_OUTBOUND_POLICY } from "#lib/server/http/outbound-policy.ts";
import { afterAll, describe, expect, it, vi } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { meetingType, protocol } from "../db/schema/index.ts";
import {
	dataOf,
	registerWebhookDeps,
	webhookHandler,
	webhookJobs,
} from "./index.ts";
import { DELIVER_JOB, PURGE_JOB, PURGE_CRON } from "./deliver.ts";
import type { WebhookDeps } from "./deliver.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const connection = connect(dbConnectionOptions(config.db), 4);
afterAll(async () => {
	await connection.close();
});

const deps = {
	database: connection.db,
	publicUrl: "https://example.org",
} as unknown as WebhookDeps;

describe("the data of a status change and an agenda lock", () => {
	it("reads the protocol's label, date and link from the database", async () => {
		const [type] = await connection.db
			.insert(meetingType)
			.values({ name: "Board meeting", shortName: "Board" })
			.returning({ id: meetingType.id });
		const [row] = await connection.db
			.insert(protocol)
			.values({
				slug: "board-2026-01-05",
				typeId: type!.id,
				startsAtLocal: Temporal.PlainDateTime.from("2026-01-05T18:30:00"),
			})
			.returning({ id: protocol.id });
		const event = {
			id: "0194f0a0-0000-7000-8000-0000000000aa",
			name: "core:protocol.status-change",
			payload: { protocolId: row!.id, from: "planned", to: "draft" },
			createdAt: Temporal.Now.instant(),
		};

		expect(await dataOf(event, deps)).toEqual({
			protocolId: row!.id,
			typeId: type!.id,
			title: "Board meeting, 2026-01-05",
			date: "2026-01-05",
			url: "https://example.org/protocols/board-2026-01-05",
			from: "planned",
			to: "draft",
		});

		const lock = await dataOf(
			{
				...event,
				name: "core:agenda.lock",
				payload: {
					protocolId: row!.id,
					typeId: type!.id,
					at: "2026-01-05T10:00:00Z",
				},
			},
			deps,
		);
		expect(lock).toMatchObject({
			lockedAt: "2026-01-05T10:00:00Z",
			date: "2026-01-05",
		});
	});

	it("gives a protocol whose start is not indexed yet no date in its label", async () => {
		const [type] = await connection.db
			.insert(meetingType)
			.values({ name: "Working group", shortName: "Wgroup" })
			.returning({ id: meetingType.id });
		const [row] = await connection.db
			.insert(protocol)
			.values({ slug: "wgroup-2026-01-05", typeId: type!.id })
			.returning({ id: protocol.id });
		const data = (await dataOf(
			{
				id: "0194f0a0-0000-7000-8000-0000000000bb",
				name: "core:protocol.status-change",
				payload: { protocolId: row!.id, from: "planned", to: "in-progress" },
				createdAt: Temporal.Now.instant(),
			},
			deps,
		)) as { title: string; date: string | null };
		expect(data.title).toBe("Working group");
		expect(data.date).toBeNull();
	});

	it("fails for a protocol the database does not have", async () => {
		await expect(
			dataOf(
				{
					id: "0194f0a0-0000-7000-8000-0000000000cc",
					name: "core:protocol.status-change",
					payload: {
						protocolId: "0194f0a0-0000-7000-8000-0000000000dd",
						from: "a",
						to: "b",
					},
					createdAt: Temporal.Now.instant(),
				},
				deps,
			),
		).rejects.toThrow(/is not there/);
	});

	it("hands the handler's event to the fan-out, and runs the delivery and purge jobs", async () => {
		const enqueue = vi.fn(async () => "job");
		registerWebhookDeps(() => ({
			database: connection.db,
			jobs: { enqueue },
			hooks: { run: async () => undefined } as unknown as WebhookDeps["hooks"],
			clock: () => Temporal.Now.instant(),
			settingsKey: new Uint8Array(32),
			policy: NO_OUTBOUND_POLICY,
			publicUrl: "https://example.org",
		}));
		// No endpoint subscribes to the event: the handler acknowledges it and queues nothing.
		await webhookHandler.handle(
			{
				id: "0194f0a0-0000-7000-8000-0000000000ee",
				name: "builtin:todos/task-done",
				payload: { taskId: "t1" },
				createdAt: Temporal.Now.instant(),
			},
			{ attempt: 0 },
		);
		expect(enqueue).not.toHaveBeenCalled();

		const jobs = await webhookJobs();
		const deliver = jobs.find((job) => job.name === DELIVER_JOB)!;
		expect(deliver.retry).toMatchObject({ limit: 8 });
		// An unknown delivery is skipped by the job, without an error.
		await deliver.handler(
			{ deliveryId: "0194f0a0-0000-7000-8000-0000000000ef" },
			{ attempt: 0 } as never,
		);
		const purge = jobs.find((job) => job.name === PURGE_JOB)!;
		expect(purge.schedule).toMatchObject({ cron: PURGE_CRON });
		await purge.handler({} as never, {} as never);
	});
});
