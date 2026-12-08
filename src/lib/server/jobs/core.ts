/**
 * The core's own jobs. Plugins register theirs through the plugin runtime (later).
 */
import { getTimezone } from "#lib/time/timezone.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { Config } from "../config.ts";
import { purgeAuditDays } from "../audit/purge-command.ts";
import { type Logger, logger } from "../log.ts";
import type { JobDefinition } from "./types.ts";
import {
	PLUGIN_UPDATE_CRON,
	runUpdateCheck,
} from "../../plugin-runtime/update-check.ts";

/** Runs every day at 03:30 in the instance time zone. */
export const AUDIT_PURGE_CRON = "30 3 * * *";

/**
 * `core:audit/purge` deletes the audit entries older than `AUDIT_RETENTION_DAYS`. It is scheduled
 * only while that setting is set; the handler does nothing without it.
 */
export async function coreJobs(
	config: Config,
	{
		clock = () => Temporal.Now.instant(),
		log = logger,
	}: {
		clock?: () => Temporal.Instant;
		log?: Pick<Logger, "info">;
	} = {},
): Promise<JobDefinition[]> {
	const { retentionDays } = config.audit;
	const purge: JobDefinition = {
		name: "core:audit/purge",
		retry: { limit: 3, delaySeconds: 60, backoff: true, maxDelaySeconds: 3600 },
		handler: async () => {
			if (retentionDays === undefined) return;
			const { deleted, before } = await purgeAuditDays(
				config,
				retentionDays,
				clock,
			);
			log.info(
				{ deleted, before: before.toString(), days: retentionDays },
				`Deleted ${deleted} audit entries older than ${retentionDays} days`,
			);
		},
		schedule:
			retentionDays === undefined
				? undefined
				: {
						cron: AUDIT_PURGE_CRON,
						tz: await getTimezone(),
					},
	};
	const updates = config.pluginUpdates.enabled;
	/**
	 * `core:plugin-updates/check` compares each pinned plugin with its repository's newest release. It is
	 * scheduled daily only while `PLUGIN_UPDATE_CHECK` is on; the handler does nothing otherwise.
	 */
	const updateCheck: JobDefinition = {
		name: "core:plugin-updates/check",
		retry: {
			limit: 2,
			delaySeconds: 300,
			backoff: true,
			maxDelaySeconds: 3600,
		},
		handler: async () => {
			if (!updates) return;
			const rows = await runUpdateCheck({ now: clock() });
			log.info(
				{
					plugins: rows.length,
					newer: rows.filter((r) => r.status === "newer").length,
				},
				`Checked ${rows.length} pinned plugins for updates`,
			);
		},
		schedule: updates
			? { cron: PLUGIN_UPDATE_CRON, tz: await getTimezone() }
			: undefined,
	};
	return [purge, updateCheck];
}
