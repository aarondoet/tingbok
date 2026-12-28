/*
 * An `everyone` audience is reconciled one page of users per batch (a job each), not in one transaction. With more
 * users than one page, the event still reaches a user on the last page, and its removal reaches the same user.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type FakeCaldav,
	startFakeCaldav,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { CALDAV } from "./providers.ts";
import { task } from "./schema.ts";
import { RECONCILE_BATCH } from "./source.ts";
import type { CalendarExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const CAL = "builtin:calendar" as PluginId;
const CONSUMER = "example:meetings" as PluginId;
/** Three pages: two full ones and one short one. */
const OTHERS = RECONCILE_BATCH * 2 + 50;
/** Sorted by id after every `u-0…` user, so Ben is on the last page. */
const BEN = { kind: "user", id: "u-ben" } as const;
const SYSTEM = { kind: "system" } as const;
const SOURCE = `${CONSUMER}/meeting:1`;

const database = await useTestDatabase();
let host: TestHost;
let second: TestHost;
let benServer: FakeCaldav;
/** The batches that already ran, by job object. */
const ran = new Set<object>();
/** The pages the batches ran: the user each page starts after ("" for the first page). */
const pages = new Set<string>();

const others = Array.from({ length: OTHERS }, (_, index) => {
	const id = `u-${String(index).padStart(4, "0")}`;
	return { id, name: id, email: `${id}@example.org`, locale: "en" };
});

beforeAll(async () => {
	benServer = await startFakeCaldav({
		username: "ben",
		password: "pw-ben",
		calendars: [{ name: "home", displayName: "Home" }],
	});
	const manifest = (await import("./manifest.ts")).default;
	const server = (await import("./server.ts")).default;
	const options = {
		plugins: [
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		users: [
			...others,
			{ id: "u-ben", name: "Ben", email: "ben@example.org", locale: "en" },
		],
	};
	host = await createTestHost(options);
	second = await createTestHost(options);
	api().registerSourceKind({
		id: "meeting",
		label: "Meeting" as never,
		defaultEnabled: true,
	});
	await act(
		"saveAccount",
		{
			label: "Home",
			provider: CALDAV,
			fields: {
				serverUrl: benServer.url,
				username: "ben",
				password: "pw-ben",
			},
		},
		BEN,
	);
	const [mine] = await act<{ calendars: { id: string }[] }[]>(
		"accounts",
		{},
		BEN,
	);
	await act(
		"setCalendar",
		{ calendarId: mine!.calendars[0]!.id, isDefault: true, push: true },
		BEN,
	);
});

afterAll(async () => {
	await host?.close();
	await second?.close();
	await benServer?.close();
});

type Actor = { kind: "user" | "system"; id?: string };

async function act<T = unknown>(
	name: string,
	input: Record<string, unknown>,
	actor: Actor = SYSTEM,
): Promise<T> {
	const action = host.action(CAL, name);
	if (action === undefined) throw new Error(`no action ${name}`);
	return (await action.def.handler(
		input as never,
		{ db: host.db(CAL), actor } as never,
	)) as T;
}

function api(): CalendarExports {
	return host.access(CONSUMER).get(CAL) as CalendarExports;
}

/**
 * Runs the queued reconciliation batches until none is left. Each batch queues the next page on the instance that
 * ran it. The batches alternate between the two instances, and the first one also runs a second time on the other
 * instance, as an at-least-once delivery may.
 */
async function runReconciliation(): Promise<void> {
	let turn = 0;
	for (;;) {
		const pending: { name: string; payload: unknown; job: object }[] = [];
		for (const instance of [host, second]) {
			await instance.deliverEvents();
			for (const job of instance.enqueued) {
				if (job.name === `${CAL}/reconcile` && !ran.has(job))
					pending.push({ name: job.name, payload: job.payload, job });
			}
		}
		if (pending.length === 0) return;
		for (const batch of pending) {
			ran.add(batch.job);
			pages.add((batch.payload as { after?: string }).after ?? "");
			const runner = turn % 2 === 0 ? host : second;
			await runner.runJob(CAL, "reconcile", batch.payload);
			if (turn === 0) await second.runJob(CAL, "reconcile", batch.payload);
			turn += 1;
		}
	}
}

describe("an everyone audience, one page of users at a time", () => {
	it("reconciles every page, and reaches a user on the last page", async () => {
		pages.clear();
		await api().upsertEvent({
			sourceKey: SOURCE,
			title: "For everyone",
			start: Temporal.PlainDateTime.from("2026-12-12T18:00:00"),
			audience: { everyone: true },
		});
		await runReconciliation();
		// Three pages: the first, the one after the 200th user, and the one after the 400th.
		expect(pages.size).toBe(3);
		const tasks = await host
			.db(CAL)
			.select()
			.from(task)
			.where(eq(task.sourceKey, SOURCE));
		expect(tasks).toHaveLength(1);
		expect(tasks[0]).toMatchObject({ kind: "put" });
	});

	it("removes the event from the same user when it is removed", async () => {
		await api().removeEvent(SOURCE);
		await runReconciliation();
		const [removed] = await host
			.db(CAL)
			.select()
			.from(task)
			.where(eq(task.sourceKey, SOURCE));
		expect(removed).toMatchObject({ kind: "delete" });
	});

	it("does nothing for a source that is missing, for an explicit audience's continuation, and past the last page", async () => {
		const explicit = `${CONSUMER}/meeting:2`;
		await api().upsertEvent({
			sourceKey: explicit,
			title: "Explicit",
			start: Temporal.PlainDateTime.from("2026-12-12T20:00:00"),
			audience: { users: ["u-ben"] },
		});
		await runReconciliation();
		const count = async (sourceKey: string) =>
			(
				await host
					.db(CAL)
					.select()
					.from(task)
					.where(eq(task.sourceKey, sourceKey))
			).length;
		const before = await count(explicit);
		await host.runJob(CAL, "reconcile", {
			sourceKey: `${CONSUMER}/missing:1`,
			change: "none",
		});
		await host.runJob(CAL, "reconcile", {
			sourceKey: explicit,
			change: "continued",
			after: "u-0001",
		});
		await host.runJob(CAL, "reconcile", {
			sourceKey: SOURCE,
			change: "past",
			after: "u-zzzz",
		});
		await runReconciliation();
		expect(await count(explicit)).toBe(before);
	});
});
