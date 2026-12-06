import { randomUUID } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { kill, startInstances, until } from "./harness.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * The scheduled jobs on two instances: the queue fires a cron schedule once however many instances
 * run (the schedules are set to every minute here; the real ones are every ten minutes and daily),
 * and the stored-file cleanup jobs finish abandoned uploads, deleted files and orphaned objects,
 * also when the instance that was working is killed.
 */
const database = await useTestDatabase();
const storageDir = mkdtempSync(join(tmpdir(), "tingbok-storage-jobs-"));
afterAll(() => rmSync(storageDir, { recursive: true, force: true }));
const instances = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	STORAGE_LOCAL_DIR: storageDir,
});

const QUEUES = [
	"storage.cleanup/pending",
	"storage.cleanup/deleting",
	"storage.cleanup/orphans",
];
const DAY = 24 * 3600 * 1000;

/** Writes an object with a modification time `ageMs` in the past. */
function putObject(key: string, ageMs: number) {
	const path = join(storageDir, key);
	mkdirSync(join(storageDir, "files"), { recursive: true });
	writeFileSync(path, "bytes");
	const when = (Temporal.Now.instant().epochMilliseconds - ageMs) / 1000;
	utimesSync(path, when, when);
	return path;
}

async function seedRow(state: "pending" | "deleting", key: string) {
	await database.sql`
		INSERT INTO stored_file (id, storage_key, state, mime, kind, delete_after)
		VALUES (${randomUUID()}, ${key}, ${state}, 'text/plain', 'attachment', now() - interval '1 hour')`;
}

it("runs a cron schedule once across instances and cleans up stored files", async () => {
	const abandoned = `files/${randomUUID()}`;
	const deleted = `files/${randomUUID()}`;
	const orphan = `files/${randomUUID()}`;
	const files = {
		abandoned: putObject(abandoned, 2 * DAY),
		deleted: putObject(deleted, 2 * DAY),
		orphan: putObject(orphan, 2 * DAY),
	};
	await seedRow("pending", abandoned);
	await seedRow("deleting", deleted);

	// The queue reads the schedules from its table on every pass: make them due every minute.
	await database.sql`
		UPDATE pgboss.schedule SET cron = '* * * * *' WHERE name IN ${database.sql(QUEUES)}`;

	// The instance that fired first goes down hard; the other one carries on.
	await until(
		async () =>
			(
				await database.sql`
				SELECT 1 FROM pgboss.job WHERE name IN ${database.sql(QUEUES)}`
			).length > 0,
		150_000,
	);
	await kill(instances[0]!);

	await until(
		async () =>
			!existsSync(files.abandoned) &&
			!existsSync(files.deleted) &&
			!existsSync(files.orphan),
		150_000,
	);
	const rows = await database.sql`
		SELECT storage_key FROM stored_file WHERE storage_key IN ${database.sql([abandoned, deleted])}`;
	expect(rows).toHaveLength(0);

	// Once per due minute and queue, whichever instances were running.
	const perMinute = await database.sql`
		SELECT name, date_trunc('minute', created_on) AS minute, count(*)::int AS n
		FROM pgboss.job WHERE name IN ${database.sql(QUEUES)}
		GROUP BY 1, 2`;
	expect(perMinute.length).toBeGreaterThan(0);
	expect(perMinute.every((row) => row.n === 1)).toBe(true);
});
