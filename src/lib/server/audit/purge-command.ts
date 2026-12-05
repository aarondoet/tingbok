/**
 * `node build/audit-purge.js [--older-than-days N]`: deletes audit entries older than N days, as
 * the audit purge login (`DB_AUDIT_PURGE_USER`, else `DB_MIGRATE_USER`, else `DB_USER`). Without
 * the option, `AUDIT_RETENTION_DAYS` gives the age; with neither, nothing is deleted.
 */
import { parseArgs } from "node:util";
import { Temporal } from "#lib/time/temporal.ts";
import { type Config, dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { type Logger, logger } from "../log.ts";
import { purgeAudit } from "./chain.ts";

/** The age in days the purge removes, or why the arguments are not usable. */
export function purgeAge(
	args: string[],
	retentionDays: number | undefined,
): { days: number } | { error: string } {
	let values: { "older-than-days"?: string };
	try {
		({ values } = parseArgs({
			args,
			options: { "older-than-days": { type: "string" } },
			strict: true,
		}));
	} catch (error) {
		return { error: (error as Error).message };
	}
	const given = values["older-than-days"];
	if (given === undefined) {
		return retentionDays === undefined
			? {
					error:
						"Give the age with --older-than-days N, or set AUDIT_RETENTION_DAYS",
				}
			: { days: retentionDays };
	}
	if (!/^\d+$/.test(given) || Number(given) < 1) {
		return {
			error: "--older-than-days must be a whole number of days (1 or more)",
		};
	}
	return { days: Number(given) };
}

/**
 * Deletes the audit entries older than `days` days, as the audit purge login, in one transaction
 * (ADR 0024). Used by the command line and by the daily job (`core:audit/purge`).
 */
export async function purgeAuditDays(
	config: Config,
	days: number,
	clock: () => Temporal.Instant,
): Promise<{ deleted: number; before: Temporal.Instant }> {
	const before = clock().subtract({ hours: 24 * days });
	const { db, close } = connect(
		dbConnectionOptions(config.db, "audit-purge"),
		1,
	);
	try {
		const { deleted } = await purgeAudit(db, {
			before,
			actor: { kind: "system", id: "audit-purge" },
			clock,
		});
		return { deleted, before };
	} finally {
		await close();
	}
}

/** Runs the purge; resolves to the process's exit code. */
export async function runAuditPurge(
	config: Config,
	args: string[],
	{
		clock = () => Temporal.Now.instant(),
		log = logger,
	}: {
		clock?: () => Temporal.Instant;
		log?: Pick<Logger, "info" | "error">;
	} = {},
): Promise<number> {
	const age = purgeAge(args, config.audit.retentionDays);
	if ("error" in age) {
		log.error(age.error);
		return 2;
	}
	try {
		const { deleted, before } = await purgeAuditDays(config, age.days, clock);
		log.info(
			{ deleted, before: before.toString(), days: age.days },
			`Deleted ${deleted} audit entries older than ${age.days} days`,
		);
		return 0;
	} catch (error) {
		log.error({ err: error }, "Could not purge the audit log");
		return 1;
	}
}
