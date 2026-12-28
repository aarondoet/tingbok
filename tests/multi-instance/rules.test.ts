import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances, until } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * A rule on two instances: the rule fires once for its protocol however many instances run the jobs, and it does
 * not fire again when the reconcile runs again. The reconcile is set to every minute here (the real one runs every
 * five minutes), and the rule is late for a meeting that is still ahead, so the fire job is due at once.
 */
const database = await useTestDatabase();
const storageDir = mkdtempSync(join(tmpdir(), "tingbok-rules-"));
afterAll(() => rmSync(storageDir, { recursive: true, force: true }));
await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	STORAGE_LOCAL_DIR: storageDir,
});

/** The meeting is tomorrow, so the rule's instant, two days before, is already past. */
const RULE = {
	id: "lock-before",
	trigger: { kind: "before-start", offset: "P2D" },
	action: { id: "core/lock-agenda", config: {} },
	enabled: true,
};

/** A fire run of the reconcile takes about a minute and a half to start (the schedules check every 30 seconds). */
const FIRE_TIMEOUT = 150_000;
const RECONCILE_TIMEOUT = 240_000;

async function ruleRuns(protocolId: string): Promise<number> {
	const [row] = await database.sql<{ n: number }[]>`
		SELECT count(*)::int AS n FROM rule_run WHERE protocol_id = ${protocolId}`;
	return row!.n;
}

async function completedReconciles(): Promise<number> {
	const [row] = await database.sql<{ n: number }[]>`
		SELECT count(*)::int AS n FROM pgboss.job
		WHERE name = 'core.rules/reconcile' AND state = 'completed'`;
	return row!.n;
}

it(
	"fires a rule once across instances, and not again when the reconcile runs",
	async () => {
		const suffix = randomUUID().slice(0, 8);
		const typeId = randomUUID();
		const protocolId = randomUUID();
		await database.sql`
			INSERT INTO meeting_type (id, name, short_name, rules)
			VALUES (${typeId}, ${`Rules ${suffix}`}, ${`R${suffix}`}, ${database.sql.json([RULE])})`;
		await database.sql`
			INSERT INTO protocol (id, slug, type_id, status, starts_at_local, date_only)
			VALUES (${protocolId}, ${`r${suffix}-2020-01-01`}, ${typeId}, 'planned',
				date_trunc('day', now()) + interval '1 day 23 hours', false)`;

		// The reconcile reads its schedule from the queue's table on every pass: make it due every minute.
		await database.sql`
			UPDATE pgboss.schedule SET cron = '* * * * *'
			WHERE name = 'core.rules/reconcile'`;

		await until(async () => (await ruleRuns(protocolId)) >= 1, FIRE_TIMEOUT);
		const reconciled = await completedReconciles();
		await until(
			async () => (await completedReconciles()) >= reconciled + 2,
			RECONCILE_TIMEOUT,
		);

		expect(await ruleRuns(protocolId)).toBe(1);
		const [run] = await database.sql<{ result: { outcome: string } }[]>`
			SELECT result FROM rule_run WHERE protocol_id = ${protocolId}`;
		expect(run!.result).toEqual({ outcome: "fired" });
		const [locked] = await database.sql<{ locked: Date | null }[]>`
			SELECT agenda_locked_at AS locked FROM protocol WHERE id = ${protocolId}`;
		expect(locked!.locked).not.toBeNull();
		const [audit] = await database.sql<{ n: number }[]>`
			SELECT count(*)::int AS n FROM audit_log
			WHERE action = 'core:protocol.agenda-locked' AND target_id = ${protocolId}`;
		expect(audit!.n).toBe(1);
	},
	FIRE_TIMEOUT + RECONCILE_TIMEOUT + 60_000,
);
