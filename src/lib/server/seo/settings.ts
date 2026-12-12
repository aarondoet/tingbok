/*
 * The `seo` instance setting (§10.9): site name, description, share image and favicon. Reads go
 * through the bus cache (dropped on every instance when the setting changes, with a short TTL as a
 * safety net); a change is one transaction with its audit entry and the `seo.indexing-changed` event.
 */
import { DEFAULT_SEO_SETTINGS, SeoSettings } from "#lib/seo/settings.ts";
import {
	appendAudit,
	type AuditActor,
	type AuditRequest,
} from "../audit/log.ts";
import type { Database, Transaction } from "../db/client.ts";
import {
	defineInstanceSetting,
	readInstanceSetting,
	writeInstanceSetting,
} from "../db/instance-settings.ts";
import type { CoreHooks } from "../hook-points.ts";

export const seoSetting = defineInstanceSetting(
	"seo",
	SeoSettings,
	DEFAULT_SEO_SETTINGS,
);

/** The `cache` topic that drops the settings on every instance. */
export const SEO_SETTINGS_TOPIC = "seo-settings";

/** What the cache needs of the bus and the pool. */
export type SeoSettingsDeps = {
	database: Database;
	cached<T>(
		key: string,
		loader: () => Promise<T>,
		options: { invalidatedBy: string },
	): Promise<T>;
};

export type StoredSeoSettings = { value: SeoSettings; version: number };

/** The current settings (cached; the version is part of public pages' validators). */
export function readSeoSettings(
	deps: SeoSettingsDeps,
): Promise<StoredSeoSettings> {
	return deps.cached(
		"seo-settings",
		() => readInstanceSetting(deps.database, seoSetting),
		{ invalidatedBy: SEO_SETTINGS_TOPIC },
	);
}

export type SaveDeps = {
	hooks: CoreHooks;
	publish(tx: Transaction, topic: string): Promise<void>;
};

/**
 * Stores the settings in `tx`: value, audit entry `core:seo.settings-changed` (before and after), the
 * bus invalidation and the `seo.indexing-changed` event. `expectedVersion` makes it a compare-and-set;
 * returns `false` when someone else wrote first.
 */
export async function saveSeoSettings(
	tx: Transaction,
	deps: SaveDeps,
	input: {
		value: SeoSettings;
		before: SeoSettings;
		expectedVersion?: number;
		actor: AuditActor;
		request?: AuditRequest;
	},
): Promise<boolean> {
	const result = await writeInstanceSetting(tx, seoSetting, input.value, {
		expectedVersion: input.expectedVersion,
	});
	if (!result.ok) return false;
	await appendAudit(tx, {
		action: "core:seo.settings-changed",
		actor: input.actor,
		metadata: { before: input.before, after: input.value },
		request: input.request,
	});
	await deps.publish(tx, SEO_SETTINGS_TOPIC);
	await deps.hooks.run("seo.indexing-changed", { scope: "settings" }, { tx });
	return true;
}
