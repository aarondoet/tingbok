/** Exports (ADR 0073): the instance's dependencies, its datasets and the service. Import from here. */
import { acting } from "#lib/plugin-runtime/acting.ts";
import { createDatasetRunner } from "@tingbok/plugin-sdk/runtime/server";
import type { PluginDb } from "@tingbok/plugin-sdk";
import { m } from "#lib/i18n/generated/messages.js";
import { bundled } from "#lib/plugin-runtime/bundled.ts";
import {
	hookEngine,
	registrations,
	runInPluginTransaction,
} from "#lib/plugin-runtime/instance.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import { deleteUnusedUser } from "../auth/delete.ts";
import { hookUserEvents } from "../auth/events.ts";
import { db } from "../db/index.ts";
import { reconcileDeleted } from "../indexer/compile.ts";
import { instanceIndexerDeps } from "../indexer/index.ts";
import { purgeProtocol } from "../protocols/purge.ts";
import { logger } from "../log.ts";
import type { Policy } from "../permissions/policy.ts";
import {
	protocolAccessDeps,
	type ProtocolAccessDeps,
} from "../protocol-access/index.ts";
import { config } from "../startup.ts";
import { storage } from "../storage/index.ts";
import { appVersion } from "../version.ts";
import { coreDatasets } from "./core-datasets.ts";
import type { DownloadDeps, RunDeps } from "./exports.ts";
import type { ProtocolZipDeps } from "./protocol-zip.ts";

const clock = () => Temporal.Now.instant();

const core = new Map(
	coreDatasets({
		manifests: () => bundled.map((entry) => entry.manifest),
		timeZone: () => getTimezone(),
		clock,
		purgeProtocol: (tx, id, options) =>
			purgeProtocol(
				{
					hooks: hookEngine.core,
					reconcile: async (inner, protocolId) =>
						reconcileDeleted(await instanceIndexerDeps(), inner, protocolId),
				},
				tx,
				id,
				options,
			),
		purgeUser: (tx, id, { actor }) =>
			deleteUnusedUser(tx, id, actor, {
				events: hookUserEvents(hookEngine.core),
				clock,
			}),
	}).map((entry) => [entry.key, entry]),
);

/** Every data set of the instance: core's own, then those of the running plugins. */
export const instanceDatasets = createDatasetRunner({
	registrations: {
		datasets: () => [...core.values(), ...registrations.datasets()],
		dataset: (key: string) => core.get(key) ?? registrations.dataset(key),
	},
	transact: (source, fn) =>
		source === "core"
			? db().transaction((tx) => fn(tx as unknown as PluginDb))
			: acting.asSystem(() => runInPluginTransaction(source, fn)),
	bind: acting.bind,
	reasons: {
		invalid: m.ui_dataset_record_invalid,
		duplicate: m.ui_dataset_record_duplicate,
	},
});

/** What a download of an export needs of this instance. */
export function exportDeps(): DownloadDeps {
	return {
		clock,
		files: {
			database: db(),
			storage: storage(),
			pendingGraceSeconds: config().storage.pendingGraceSeconds,
			clock,
		},
	};
}

/** What building an export needs of this instance. */
export function exportRunDeps(): RunDeps {
	return {
		...exportDeps(),
		zip: {
			database: db(),
			access: protocolAccessDeps(),
			storage: storage(),
			datasets: instanceDatasets,
			appVersion,
		},
	};
}

/** What the ZIP of one protocol needs of this instance. */
export function protocolZipDeps(
	policy: Policy,
	access: ProtocolAccessDeps = protocolAccessDeps(),
): ProtocolZipDeps {
	return {
		database: access.database,
		access,
		policy,
		storage: storage(),
		clock,
		appVersion,
		log: logger,
	};
}
