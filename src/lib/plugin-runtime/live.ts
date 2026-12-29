/*
 * The plugins this instance runs, kept in step with the stored enablement.
 * `startPluginActivation` builds the registry and the activation once the permissions and the bus are
 * up; every enable, disable or purge on any instance publishes a `plugin` message, and this instance
 * re-reads the enablement then. Requests also re-read it after a safety-net time to live, so a lost
 * message cannot leave the instance behind for long.
 */
import { getRequestEvent } from "$app/server";
import { displayOf } from "#lib/editor/preview/display.ts";
import type {
	PluginId,
	ServerContext,
	TimezoneContext,
} from "@tingbok/plugin-sdk";
import { meta } from "#lib/i18n/generated/meta.js";
import { textInSources } from "#lib/i18n/runtime.ts";
import type { Handle } from "@sveltejs/kit/hooks";
import { Temporal } from "#lib/time/temporal.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import { bus } from "../server/bus/index.ts";
import { FRONT_MATTER_TOPIC } from "../server/front-matter/schemas.ts";
import type { Config } from "../server/config.ts";
import type { Database } from "../server/db/client.ts";
import { db, transaction } from "../server/db/index.ts";
import { storage } from "../server/storage/index.ts";
import { NO_OUTBOUND_POLICY } from "../server/http/outbound-policy.ts";
import { loadPolicy } from "../server/permissions/index.ts";
import {
	allowsPluginActor,
	type PluginPermissionDeps,
} from "../server/permissions/plugin-check.ts";
import { resourceRefsOf } from "../server/permissions/resources.ts";
import { attachmentSource } from "../server/pdf/attachment-source.ts";
import { pdfPool } from "../server/pdf/index.ts";
import {
	pluginHtml,
	pluginPdf,
	type PluginPdfDeps,
	pluginStoredExport,
} from "../server/pdf/plugin-export.ts";
import { resolveTemplate } from "../server/pdf/templates.ts";
import {
	pluginFileStorage,
	type PluginFileDeps,
} from "../server/plugin-storage/files.ts";
import { userDirectory } from "../server/auth/directory.ts";
import { logger } from "../server/log.ts";
import {
	accessChecker,
	protocolAccessDeps,
	protocolReader,
} from "../server/protocol-access/index.ts";
import { config as startupConfig } from "../server/startup.ts";
import { corePermissions } from "../server/permissions/core.ts";
import { rebuildPermissionRegistry } from "../server/permissions/index.ts";
import { setActiveSources } from "../server/i18n.ts";
import {
	type Activation,
	CORE_SOURCE,
	PluginActivation,
	type PluginRow,
	refreshInBackground,
	requireProtocolAccess,
	unownedSourcesOf,
} from "@tingbok/plugin-sdk/runtime";
import type { Attachments, ProtocolAccessRight } from "@tingbok/plugin-sdk";
import {
	type BundledManifest,
	bundled,
	builtInIds,
	bundledInfo,
	bundledVersion,
	declaredRangeOf,
	installedOf,
	ownedSourceIds,
	serverEntries,
	sourceOf,
} from "./bundled.ts";
import { catalogue, type PluginView } from "./catalogue.ts";
import { pluginCache } from "./cache.ts";
import { pluginRateLimit } from "./rate-limit.ts";
import { pluginBinaries } from "./binaries.ts";
import { pluginOutboundHttp } from "./outbound-http.ts";
import { pluginSecrets } from "./secrets.ts";
import { liveSyntaxRegistry, parsedTreeOf } from "./syntax.ts";
import { appendUpdateIn, notifyOpenRooms } from "../server/collab/index.ts";
import { attachmentDeps } from "../server/attachments/index.ts";
import { pluginAttachments } from "../server/attachments/plugin-attachments.ts";
import { pluginWrites } from "../server/protocol-access/plugin-writes.ts";
import { typeReaderOf } from "../server/meeting-types/readable.ts";
import {
	type PlannedProtocols,
	plannedProtocolsOf,
} from "../server/protocols/planned.ts";
import { instanceIndexerDeps } from "../server/indexer/index.ts";
import { toPlainText } from "#lib/syntax/plain-text.ts";
import { auth } from "../server/auth/index.ts";
import { availableLocales } from "../server/i18n.ts";
import type { Actor } from "../server/permissions/types.ts";
import { acting, userActor } from "./acting.ts";
import { actionActorOf } from "./actions.ts";
import { startPluginRelay } from "./events.ts";
import {
	activePluginIds,
	hookEngine,
	registrations,
	setActivePlugins,
} from "./instance.ts";
import {
	type ActingContext,
	actingContext,
} from "@tingbok/plugin-sdk/runtime/server";
import {
	buildServerContext,
	pluginSettings,
} from "@tingbok/plugin-sdk/runtime";
import {
	ServerPlugins,
	type SetupEntry,
	setUpServers,
} from "@tingbok/plugin-sdk/runtime";
import { createDatasetConsumer } from "@tingbok/plugin-sdk/runtime/server";
import { auditDatasetPurged } from "../server/audit/core.ts";
import { auditActorOf } from "../server/export/core-datasets.ts";
import { enqueueCompile } from "../server/indexer/compile.ts";
import { jobs } from "../server/jobs/index.ts";
import { DEFAULT_LOCALE } from "../server/pdf/plugin-export.ts";
import { pluginLifecycle } from "../server/protocols/plugin-lifecycle.ts";
import { instancePublishDeps } from "../server/protocols/publish-instance.ts";
import { instanceDatasets } from "../server/export/index.ts";
import { pluginSeo } from "../server/seo/plugin.ts";
import { instanceNoindex, seoSettings } from "../server/seo/index.ts";
import { recordOccasion } from "../server/rules/engine.ts";
import { instanceRulesDeps } from "../server/rules/instance.ts";
import { pluginRules } from "./rules.ts";
import { settingsStore } from "./settings-instance.ts";
import { PluginRegistry, registryWarnings } from "@tingbok/plugin-sdk/runtime";
import {
	type CommandDeps,
	enableBuiltInsOnFirstBoot,
	type FirstBootResult,
} from "./admin.ts";
import {
	closePluginPool,
	pluginDb,
	pluginSchemaName,
	pluginSchemas,
	provisionPlugin,
	purgePlugin,
	withFirstBootLock,
} from "./db.ts";

/** How long a request trusts the activation it last read (the safety net behind the bus). */
export const ACTIVATION_TTL = Temporal.Duration.from({ seconds: 30 });

type Live = { activation: PluginActivation; registry: PluginRegistry };
let live: Live | undefined;

function current(): Live {
	if (!live)
		throw new Error(
			"The plugin activation was used before startPluginActivation()",
		);
	return live;
}

/** Message sources that no bundled plugin owns (a test-only translation of core), kept active. */
function unownedSources(): number[] {
	return unownedSourcesOf(
		Object.keys(meta.defined).map(Number),
		ownedSourceIds(),
	);
}

/** The enablement rows and the epoch, read from the database. */
async function readEnablement(
	database: Database = db(),
): Promise<{ epoch: number; rows: PluginRow[] }> {
	const [states, activationRow] = await Promise.all([
		database.query.pluginState.findMany({
			columns: {
				pluginId: true,
				enabled: true,
				installedVersion: true,
				enableSeq: true,
			},
		}),
		database.query.pluginActivation.findFirst({
			where: { id: true },
			columns: { epoch: true },
		}),
	]);
	return {
		epoch: activationRow!.epoch,
		rows: states.map((row) => ({
			pluginId: row.pluginId as PluginId,
			enabled: row.enabled,
			installedVersion: row.installedVersion,
			enableSeq: row.enableSeq,
		})),
	};
}

/** Makes an activation the one this instance runs: plugin order, message sources, and routes. */
function applyActivation(activation: Activation): void {
	setActivePlugins(activation.order);
	setActiveSources(activation.sources, activation.epoch);
}

/**
 * Builds the instance's registry and activation and loads the enablement. Call it once, after the
 * permissions and the bus have started; it subscribes to the `plugin` channel and resyncs with the
 * bus, so every instance follows every change.
 */
export async function startPluginActivation(): Promise<Activation> {
	const registry = new PluginRegistry(installedOf(), {
		base: [corePermissions],
		rebuildPermissions: (plugins) => rebuildPermissionRegistry(plugins),
		warn: registryWarnings(logger),
	});
	const activation = new PluginActivation({
		sourceOf,
		unowned: unownedSources(),
		read: async () => {
			const { epoch, rows } = await readEnablement();
			// A plugin whose setup failed on this instance does not run.
			return {
				epoch,
				rows: rows.filter(
					(row) => serverPlugins?.isFailed(row.pluginId) !== true,
				),
			};
		},
		registry,
		apply: applyActivation,
		clock: () => Temporal.Now.instant(),
		ttl: ACTIVATION_TTL,
	});
	live = { activation, registry };
	const refresh = () => refreshInBackground(activation, logger);
	bus().subscribe("plugin", refresh);
	bus().onResync(refresh);
	startPluginRelay();
	return activation.refresh();
}

/**
 * First boot: enables the built-in plugins in build order (`plugins.config.ts`) on a database whose
 * enablement was never stored, once across the instances. Third-party plugins are never enabled here:
 * they stay disabled until an administrator enables them. Call it after `startPluginActivation`, so
 * each enable applies to this instance at once.
 */
export async function startFirstBoot(
	config: Config,
	ids: readonly PluginId[] = builtInIds(),
): Promise<FirstBootResult> {
	const result = await enableBuiltInsOnFirstBoot(commandDeps(config), {
		ids,
		actor: { kind: "system" },
		lock: (run) => withFirstBootLock(config, run),
	});
	// Without a built-in nothing is stored, so every start runs again and has nothing to say.
	if (result.enabled.length > 0 || result.skipped.length > 0) {
		logger.info(
			{ enabled: result.enabled, skipped: result.skipped },
			"First start: the built-in plugins were enabled",
		);
	}
	return result;
}

/** The activation this instance runs, after a fresh read when the last one is old. */
export function ensurePluginActivation(): Promise<Activation> {
	return current().activation.ensure();
}

/** Re-reads the enablement now (after a change on this instance). */
export function refreshPluginActivation(): Promise<Activation> {
	return current().activation.refresh();
}

/** The activation as last read (no database access). */
export function currentActivation(): Activation {
	return current().activation.current;
}

/** Whether a plugin runs on this instance now, by the activation as last read. */
export function pluginRunning(pluginId: string): boolean {
	return (currentActivation().order as readonly string[]).includes(pluginId);
}

/** The registry of the installed plugins, with the resolution of the last read. */
export function pluginRegistry(): PluginRegistry {
	return current().registry;
}

/** The commands' dependencies on this instance (enablement, purge, bus and hooks). */
export function commandDeps(config: Config): CommandDeps {
	return {
		database: db(),
		registry: pluginRegistry(),
		bundled: (id: PluginId) => bundledInfo(id),
		provision: (id, folder) => provisionPlugin(config, id, folder),
		ask: (name, pluginId) => hookEngine.run(name, { pluginId }),
		hook: (name, pluginId, tx) => hookEngine.run(name, { pluginId }, { tx }),
		publish: async (tx, epoch) => {
			await bus().publish(tx, "plugin", String(epoch));
			// The enabled plugins' claims are part of every compiled front-matter schema.
			await bus().publish(tx, "cache", FRONT_MATTER_TOPIC);
		},
		refresh: () => refreshPluginActivation(),
		closePool: (id) => closePluginPool(id),
		purge: (id, actor) => purgePlugin(config, id, actor),
		rows: async () => (await readEnablement()).rows,
	};
}

/** The request hook: a request runs with the activation as current as the safety net allows. */
export const handleActivation: Handle = async ({ event, resolve }) => {
	await ensurePluginActivation();
	return resolve(event);
};

/**
 * The admin's view of every bundled plugin, with the enablement as stored now. `entries` replaces the
 * bundled plugins (tests); the folders of their migrations come from the build as well.
 */
export async function pluginCatalogue(
	entries: readonly BundledManifest[] = bundled,
): Promise<{ epoch: number; plugins: PluginView[] }> {
	const [{ rows }, activation] = [await readEnablement(), currentActivation()];
	const schemas = await pluginSchemas();
	return {
		epoch: activation.epoch,
		plugins: catalogue({
			plugins: entries.map((entry) => ({
				manifest: entry.manifest,
				// The plugin's own texts, whether or not it runs: a disabled plugin is still named.
				title: textInSources(entry.manifest.title, [
					entry.sourceId,
					CORE_SOURCE,
				]),
				description: textInSources(entry.manifest.description, [
					entry.sourceId,
					CORE_SOURCE,
				]),
				hasMigrations:
					bundledInfo(entry.id as PluginId, entries)?.folder !== undefined,
				hasData: schemas.has(pluginSchemaName(entry.id as PluginId)),
			})),
			rows,
			resolution: activation.resolution,
		}),
	};
}

let serverPlugins: ServerPlugins | undefined;

/**
 * Runs the bundled plugins' server setups, once, before the job queue starts (their jobs are defined
 * by then). A failed setup leaves its plugin out of the activation (`readEnablement` drops it).
 */
export async function startPluginServers(
	entries: readonly SetupEntry[] = serverEntries(),
): Promise<ServerPlugins> {
	const plugins = new ServerPlugins({
		isActive: (id) => activePluginIds().includes(id),
		versionOf: bundledVersion,
		declaredRange: declaredRangeOf,
		undeclared: (consumer, plugin) =>
			logger.warn(
				{ consumer, plugin },
				"A plugin reads another plugin it does not declare as a dependency",
			),
		extensionFailed: (consumer, plugin, err) =>
			logger.error(
				{ plugin: consumer, target: plugin, err },
				"A plugin could not register with another plugin",
			),
	});
	await setUpServers({
		entries,
		registrations,
		plugins,
		context: (entry, registered, access) =>
			contextFor(entry, registered, access),
		log: logger,
	});
	serverPlugins = plugins;
	return plugins;
}

/** The instance's services a plugin's files use (read at each call). */
export function livePluginFileDeps(): PluginFileDeps {
	return {
		database: db(),
		storage: storage(),
		pendingGraceSeconds: startupConfig().storage.pendingGraceSeconds,
		clock: () => Temporal.Now.instant(),
	};
}

/** The language a user saved; `undefined` for an unknown user. */
async function savedLocale(userId: string): Promise<string | undefined> {
	const row = await db().query.user.findFirst({
		columns: { locale: true },
		where: { id: userId },
	});
	return row?.locale;
}

/** The instance's services a plugin's PDF export uses (read at each call). */
export function livePluginPdfDeps(): PluginPdfDeps {
	return {
		database: db(),
		access: protocolAccessDeps(),
		loadPolicy,
		userLocale: savedLocale,
		hooks: hookEngine.core,
		storage: storage(),
		pool: pdfPool(),
		attachments: (protocolId) => attachmentSource(db(), storage(), protocolId),
		parseOptions: liveSyntaxRegistry().parseOptions,
		display: (context) => displayOf(liveSyntaxRegistry(), context),
		clock: () => Temporal.Now.instant(),
		template: (typeId) => resolveTemplate(db(), storage(), typeId),
		timeZone: (protocolId) => getTimezone({ protocol: { id: protocolId } }),
	};
}

/** The exports of protocols for one plugin (`ctx.protocols.exportPdf` and others), for whoever it acts for. */
export function livePluginExports(
	pluginId: PluginId,
): Pick<
	ServerContext["protocols"],
	"exportPdf" | "exportHtml" | "readStoredExport"
> {
	return {
		exportPdf: ({ protocolId, ...options }) =>
			pluginPdf(livePluginPdfDeps(), protocolId, options, acting.current()),
		exportHtml: ({ protocolId, ...options }) =>
			pluginHtml(livePluginPdfDeps(), protocolId, options, acting.current()),
		readStoredExport: (input) =>
			pluginStoredExport(
				livePluginPdfDeps(),
				pluginId,
				input,
				acting.current(),
			),
	};
}

/** Refuses a plugin's change at system level that its manifest does not declare (`protocolAccess`). */
function protocolAccessOf({
	id,
	manifest,
}: Pick<SetupEntry, "id" | "manifest">) {
	return (right: ProtocolAccessRight, actor: { readonly kind: string }) =>
		requireProtocolAccess(id, manifest.protocolAccess, right, actor);
}

/**
 * The planned protocols of one plugin (`ctx.protocols.create` and `deletePlanned`), on this instance's
 * database. A deletion reconciles the protocol's items against an empty text, as a protocol deletion does.
 */
function plannedProtocols(entry: SetupEntry): PlannedProtocols {
	return plannedProtocolsOf(() => ({
		database: db(),
		pluginId: entry.id,
		hooks: hookEngine.core,
		loadPolicy,
		actor: acting.current,
		demand: protocolAccessOf(entry),
		indexer: instanceIndexerDeps,
	}));
}

/** The lifecycle changes of one plugin (`ctx.protocols.changeStatus`, `publish` and `unpublish`). */
export function livePluginLifecycle(
	entry: Pick<SetupEntry, "id" | "manifest">,
): ReturnType<typeof pluginLifecycle> {
	return pluginLifecycle(() => ({
		database: db(),
		pluginId: entry.id,
		hooks: hookEngine.core,
		loadPolicy,
		actor: acting.current,
		demand: protocolAccessOf(entry),
		enqueueCompile: (tx, protocolId) => enqueueCompile(jobs(), tx, protocolId),
		publishing: instancePublishDeps,
		userLocale: savedLocale,
		defaultLocale: DEFAULT_LOCALE,
	}));
}

/** The attachments of protocols for one plugin (`ctx.attachments`). */
export function livePluginAttachments(
	entry: Pick<SetupEntry, "id" | "manifest">,
): Attachments {
	return pluginAttachments(() => ({
		...attachmentDeps(),
		pluginId: entry.id,
		loadPolicy,
		actor: acting.current,
		demand: protocolAccessOf(entry),
	}));
}

/** The host's answer to a plugin's `permissions.allows`: the policy decides for whoever the plugin acts for. */
export function livePermissionsAllows(
	deps: PluginPermissionDeps,
): ServerContext["permissions"]["allows"] {
	return (question) => allowsPluginActor(deps, question);
}

/** Who a plugin's code can act for on this instance. A user counts with their current groups. */
export function liveActingContext(): ActingContext {
	return actingContext(acting, {
		system: { kind: "system" },
		anonymous: { kind: "anonymous" },
		user: (userId) => userActor(auth().groups, userId),
	});
}

/**
 * The allow-list of a plugin's outgoing requests (ADR 0067): the `outbound` variable the plugin declares in its
 * manifest, read by the operator at startup. A plugin without one gets the empty policy. A plugin cannot widen it.
 */
function outboundPolicyOf(id: PluginId) {
	return startupConfig().plugins[id]?.policy ?? NO_OUTBOUND_POLICY;
}

const refOf = (id: string | undefined) =>
	id === undefined ? undefined : { id };

/** The zone a plugin asks for (`ctx.time.getTimezone`): plugins give ids, `getTimezone()` takes references. */
const zoneForPlugin = ({
	protocolId,
	typeId,
	userId,
}: TimezoneContext = {}): Promise<string> =>
	getTimezone({
		protocol: refOf(protocolId),
		meetingType: refOf(typeId),
		user: refOf(userId),
	});

/**
 * Until when the user of this request has confirmed that it is them (`ctx.auth.confirmedUntil`). It belongs to the
 * session, so nobody has outside a request, and neither has another user than the one who sent it.
 */
export async function liveConfirmedUntil(
	actor: Actor,
): Promise<Temporal.Instant | undefined> {
	let locals: App.Locals;
	try {
		({ locals } = getRequestEvent());
	} catch {
		return undefined;
	}
	const { session, user } = locals;
	return user && session && actor.kind === "user" && actor.id === user.id
		? auth().confirmation.confirmedUntil({
				userId: user.id,
				sessionId: session.id,
			})
		: undefined;
}

/** The server context of one plugin, from this instance's services. */
function contextFor(
	entry: SetupEntry,
	registered: Parameters<typeof buildServerContext>[0]["registrations"],
	access: Parameters<typeof buildServerContext>[0]["plugins"],
): ServerContext {
	const id = entry.id;
	const protocols = { ...protocolAccessDeps(), actor: acting.current };
	return buildServerContext({
		acting: liveActingContext(),
		id,
		version: entry.version,
		db: () => pluginDb(startupConfig(), id),
		logger: logger.child({ plugin: id }) as ServerContext["logger"],
		config: {
			baseUrl: startupConfig().publicUrl,
			timeZone: startupConfig().timezone.zone,
		},
		env: startupConfig().plugins[id]?.values ?? {},
		settings: pluginSettings(
			id,
			settingsStore().forPlugin(id, entry.manifest.settings ?? {}),
		),
		hooks: hookEngine.hooksFor(id),
		registrations: registered,
		plugins: access,
		localeOf: async (userId) => {
			const row = await db().query.user.findFirst({
				where: { id: userId },
				columns: { locale: true },
			});
			if (!row) throw new Error(`No user ${userId} has a saved language`);
			return row.locale;
		},
		confirmedUntil: () => liveConfirmedUntil(acting.current()),
		users: userDirectory(),
		timeZone: zoneForPlugin,
		languages: () => availableLocales().map(({ locale }) => locale),
		attachments: livePluginAttachments(entry),
		rules: pluginRules(entry.manifest, (occasion) =>
			recordOccasion(instanceRulesDeps(), occasion),
		),
		storage: pluginFileStorage(id, livePluginFileDeps),
		rateLimit: pluginRateLimit(id),
		cache: pluginCache(id),
		secrets: pluginSecrets(id, startupConfig().settingsEncryptionKey.reveal()),
		http: pluginOutboundHttp({
			policy: outboundPolicyOf(id),
		}),
		binaries: pluginBinaries(id),
		protocols: protocolReader(
			protocols,
			parsedTreeOf,
			{
				...pluginWrites({
					...protocols,
					pluginId: id,
					registry: liveSyntaxRegistry,
					appendIn: appendUpdateIn,
					afterCommit: notifyOpenRooms,
					demand: protocolAccessOf(entry),
					context: async () => (await instanceIndexerDeps()).context(),
					asSystem: acting.asSystem,
				}),
				...livePluginLifecycle(entry),
				...livePluginExports(id),
			},
			plannedProtocols(entry),
		),
		datasets: createDatasetConsumer({
			plugin: id,
			access: entry.manifest.datasetAccess,
			runner: () => instanceDatasets,
			actor: () => actionActorOf(acting.current()),
			purged: async (purge) => {
				const actor = auditActorOf(purge.actor);
				await transaction((tx) => auditDatasetPurged(tx, { ...purge, actor }));
			},
		}),
		text: { toPlainText },
		...pluginSeo({
			decision: () => ({
				database: db(),
				hooks: hookEngine.core,
				instanceNoindex: instanceNoindex(),
			}),
			settings: seoSettings,
		}),
		access: accessChecker(protocols),
		permissionsAllows: livePermissionsAllows({
			...protocols,
			...resourceRefsOf(db),
		}),
		types: typeReaderOf({
			database: db,
			actor: acting.current,
			policy: protocols.loadPolicy,
		}),
	});
}

/**
 * Development only (called from `dev.ts`): runs one plugin's server setup again in this process. Its hooks
 * and registrations (actions, routes, jobs, events) are dropped first and defined again by the new setup,
 * and the activation is refreshed. Returns the reason when the setup failed; the plugin then stays out of
 * the activation until a later reload succeeds.
 */
export async function reloadServerEntry(
	entry: SetupEntry,
): Promise<string | undefined> {
	const plugins = pluginServers();
	hookEngine.removePlugin(entry.id);
	registrations.forget(entry.id);
	plugins.reset(entry.id);
	await setUpServers({
		entries: [entry],
		registrations,
		plugins,
		context: (setupEntry, registered, access) =>
			contextFor(setupEntry, registered, access),
		log: logger,
	});
	await refreshPluginActivation();
	return plugins.failures().get(entry.id);
}

/** The server setups of this instance, once they have run. */
export function pluginServers(): ServerPlugins {
	if (!serverPlugins) {
		throw new Error("The plugin servers were used before startPluginServers()");
	}
	return serverPlugins;
}
