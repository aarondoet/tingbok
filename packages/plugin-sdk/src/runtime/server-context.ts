/*
 * The server context a plugin's `setup` receives. Each service is the host's own
 * where this release has it: the database of the plugin's schema, the logger, the instance's
 * configuration, the settings store, the hooks, the registrations (actions, routes, jobs, events),
 * the active plugins' exports, the user's language and the instance time zone. A service that this
 * release does not have yet throws `PluginServiceUnavailable` when it is used, and permissions answer
 * "no" (fail closed), so a plugin never gets more than the host gives it.
 */
import { sql } from "drizzle-orm";
import { AUDIT_TABLE, pluginSchemaName } from "./database.ts";
import type { ServerPluginAccess } from "../plugin/exports.ts";
import type { Attachments } from "../plugin/attachments.ts";
import type { Rules } from "../plugin/rules.ts";
import type { PluginId } from "../plugin/id.ts";
import type {
	ProtocolReader,
	SitemapSource,
	TimezoneContext,
	TypeReader,
} from "../plugin/context.ts";
import type {
	InstanceConfig,
	PluginDb,
	ServerContext,
} from "../plugin/context.ts";
import type { Temporal } from "../time/index.ts";
import type { AccessChecker, IdentityAssign } from "../syntax/types.ts";
import type { AvailabilityPredicate } from "./registrations.ts";
import { AccessDenied } from "../plugin/errors.ts";
import type { ActingContext } from "./acting.ts";
import type { DatasetConsumer, DatasetDefinition } from "../plugin/datasets.ts";
import type { ViewDefinition, Views } from "../plugin/views.ts";
import type { Live } from "../plugin/live.ts";

/**
 * One scope of a plugin's settings as its context uses it: the host's store passes its own scopes,
 * which have more methods.
 */
export interface SettingsScope {
	get(): Promise<Record<string, unknown>>;
	set(
		patch: Record<string, unknown>,
		options: { actor: { kind: "plugin"; id: PluginId } },
	): Promise<void>;
}

/** A plugin's settings store: the global scope, one per user and one per meeting type. */
export interface SettingsStore {
	global: SettingsScope;
	user(userId: string): SettingsScope;
	type(typeId: string): SettingsScope;
}

/** The host's registrations of a plugin, as its context uses them. */
export type ContextRegistrations = Pick<
	ServerContext,
	"actions" | "routes" | "events"
> & {
	sitemap: { register(source: SitemapSource): void };
	identity: { assign(handler: IdentityAssign): void };
	availability: {
		define(name: string, predicate: AvailabilityPredicate): void;
	};
	datasets: { register(definition: DatasetDefinition): void };
	views: Views;
	live: Live;
	jobs: {
		define(name: string, handler: (payload: never) => Promise<void>): void;
		enqueue(
			name: string,
			payload: object,
			options?: { key?: string; startAfter?: Temporal.Instant },
		): Promise<void>;
		cancel(
			name: string,
			options: { key: string },
		): Promise<{ cancelled: number }>;
	};
};

/** A service this release does not provide, used by a plugin. */
export class PluginServiceUnavailable extends Error {
	override name = "PluginServiceUnavailable";
	/** The service and method the plugin used, for example `audit.write`. */
	readonly service: string;

	constructor(service: string) {
		super(`The host service ${service} is not part of this release`);
		this.service = service;
	}
}

/** Every method of `ctx.protocols`; the type makes a new one show up here. */
const PROTOCOL_METHODS: Record<keyof ProtocolReader, true> = {
	get: true,
	getBySlug: true,
	readText: true,
	readTree: true,
	readAgenda: true,
	appendToItem: true,
	editFrontMatter: true,
	editBlocks: true,
	edit: true,
	issueIds: true,
	create: true,
	deletePlanned: true,
	changeStatus: true,
	publish: true,
	unpublish: true,
	getType: true,
	listIds: true,
	find: true,
	exportPdf: true,
	exportHtml: true,
	readStoredExport: true,
};

/** Every method of `ctx.attachments`, as above. */
const ATTACHMENT_METHODS: Record<keyof Attachments, true> = {
	list: true,
	read: true,
	add: true,
	remove: true,
};

/** Throws `PluginServiceUnavailable` for each named method, so using the service says what is missing. */
function unavailable(
	service: string,
	methods: readonly string[],
): Record<string, () => never> {
	return Object.fromEntries(
		methods.map((method) => [
			method,
			() => {
				throw new PluginServiceUnavailable(`${service}.${method}`);
			},
		]),
	);
}

/** The host's services for one plugin, as the context needs them. */
export type ContextServices = {
	id: PluginId;
	version: string;
	/** Who the plugin's code acts for, and `ctx.asSystem`, `asAnonymous` and `asUser` (`acting.ts`). */
	acting: ActingContext;
	/** The plugin's own database handle; created when first used. */
	db(): PluginDb;
	logger: ServerContext["logger"];
	config: InstanceConfig;
	/** The plugin's own environment variables (`ctx.env`); empty when the host gives none. */
	env?: ServerContext["env"];
	settings: ServerContext["settings"];
	hooks: ServerContext["hooks"];
	registrations: ContextRegistrations;
	plugins: ServerPluginAccess;
	/** The user's saved language. */
	localeOf(userId: string): Promise<string>;
	/** Until when the user of this request has confirmed that it is them; nobody has when the host cannot tell. */
	confirmedUntil?(): Promise<Temporal.Instant | undefined>;
	/** The user directory (`ctx.users`); unavailable when the host does not provide one. */
	users?: ServerContext["users"];
	/** The protocol reader (`ctx.protocols`); unavailable when the host does not provide one. */
	protocols?: ProtocolReader;
	/** The files of protocols (`ctx.attachments`); unavailable when the host does not provide them. */
	attachments?: Attachments;
	/** The rules of meeting types (`ctx.rules`); unavailable when the host does not provide them. */
	rules?: Rules;
	/** The plugin's own files (`ctx.storage`); unavailable when the host does not provide them. */
	storage?: ServerContext["storage"];
	/** The database-backed rate limit (`ctx.rateLimit`); unavailable when the host does not provide one. */
	rateLimit?: ServerContext["rateLimit"];
	/** The cache with invalidation on every instance (`ctx.cache`); unavailable when the host does not provide one. */
	cache?: ServerContext["cache"];
	/** The sealing of plugin secrets (`ctx.secrets`); unavailable when the host does not provide one. */
	secrets?: ServerContext["secrets"];
	/** The guarded outgoing HTTP client (`ctx.http`); unavailable when the host does not provide one. */
	http?: ServerContext["http"];
	/** The plugin's programs (`ctx.binaries`); unavailable when the host does not provide them. */
	binaries?: ServerContext["binaries"];
	/** The read and edit checks of a protocol (`ctx.access`); unavailable when the host does not provide one. */
	access?: AccessChecker;
	/** The permission check (`ctx.permissions.allows`); when absent, every check is refused. */
	permissionsAllows?: ServerContext["permissions"]["allows"];
	/** The meeting type list (`ctx.types`); unavailable when the host does not provide one. */
	types?: TypeReader;
	/** The resolved indexing decision of a page (`ctx.seo.indexing`); unavailable when the host does not provide one. */
	indexing?: ServerContext["seo"]["indexing"];
	/** The site's public facts (`ctx.seo.site`); unavailable when the host does not provide them. */
	site?: ServerContext["seo"]["site"];
	/** The instance's time zone, or the one a `time.timezone` hook gives. */
	timeZone(context?: TimezoneContext): Promise<string>;
	/** The languages the instance has texts in. */
	languages(): readonly string[];
	/** The calls on every dataset (`ctx.datasets`, ADR 0074); unavailable when the host does not provide them. */
	datasets?: DatasetConsumer;
	/** The plain text of Markdown (`ctx.text`); unavailable when the host does not provide one. */
	text?: ServerContext["text"];
};

/** The server context of one plugin, from the host's services. */
export function buildServerContext(services: ContextServices): ServerContext {
	const { acting, registrations } = services;
	return {
		id: services.id,
		version: services.version,
		// The host's actor holds the groups as well, which are nobody's business.
		actor: () => {
			const { kind, id } = acting.current();
			return id === undefined ? { kind } : { kind, id };
		},
		asSystem: acting.asSystem,
		asAnonymous: acting.asAnonymous,
		asUser: acting.asUser,
		get db() {
			return services.db();
		},
		logger: services.logger,
		config: services.config,
		env: services.env ?? {},
		settings: services.settings,
		hooks: services.hooks,
		actions: registrations.actions,
		routes: registrations.routes,
		jobs: registrations.jobs,
		events: registrations.events,
		plugins: services.plugins,
		auth: {
			localeOf: services.localeOf,
			// Fail closed: nobody has confirmed anything until the host can tell.
			confirmedUntil: async () =>
				services.acting.current().kind === "user"
					? await services.confirmedUntil?.()
					: undefined,
		},
		users:
			services.users ??
			unavailable("users", ["get", "list", "search", "withGroups"]),
		time: { getTimezone: services.timeZone },
		languages: services.languages,
		// Fail closed: a permission a plugin asks about is not granted until the host can answer.
		permissions: {
			allows: services.permissionsAllows ?? (async () => false),
		},
		audit: {
			async write(
				tx: PluginDb,
				entry: Parameters<ServerContext["audit"]["write"]>[1],
			) {
				const current = acting.current();
				if (entry.actor !== undefined && current.kind !== "system") {
					throw new AccessDenied("only the system names somebody else");
				}
				// Without an actor the relay names the plugin.
				const { kind, id } = entry.actor ?? current;
				const actor = kind === "system" ? undefined : { kind, id };
				// raw-sql: writes the plugin's own _audit, a host-managed table that Drizzle does not know; the action check is the table's.
				await tx.execute(
					sql`INSERT INTO ${sql.identifier(pluginSchemaName(services.id))}.${sql.identifier(AUDIT_TABLE)} (action, subject, data, actor_kind, actor_id) VALUES (${entry.action}, ${entry.subject ?? null}, ${JSON.stringify(entry.data ?? {})}::text::jsonb, ${actor?.kind ?? null}, ${actor?.id ?? null})`,
				);
			},
		},
		storage:
			services.storage ??
			unavailable("storage", ["put", "get", "read", "list", "delete"]),
		rateLimit: services.rateLimit ?? unavailable("rateLimit", ["consume"]),
		cache: services.cache ?? unavailable("cache", ["cached", "invalidate"]),
		secrets: services.secrets ?? unavailable("secrets", ["seal", "open"]),
		http: services.http ?? unavailable("http", ["fetch"]),
		binaries: services.binaries ?? unavailable("binaries", ["path"]),
		access:
			services.access ??
			unavailable("access", ["canRead", "canReadInternal", "canEdit"]),
		types: services.types ?? unavailable("types", ["readable", "readers"]),
		protocols:
			services.protocols ??
			unavailable("protocols", Object.keys(PROTOCOL_METHODS)),
		attachments:
			services.attachments ??
			unavailable("attachments", Object.keys(ATTACHMENT_METHODS)),
		rules: services.rules ?? unavailable("rules", ["fire"]),
		text: services.text ?? unavailable("text", ["toPlainText"]),
		identity: {
			assign: (handler: IdentityAssign) =>
				registrations.identity.assign(handler),
		},
		availability: {
			define: (name: string, predicate: AvailabilityPredicate) =>
				registrations.availability.define(name, predicate),
		},
		datasets: {
			...(services.datasets ??
				unavailable("datasets", [
					"all",
					"list",
					"export",
					"titles",
					"disclose",
					"purge",
				])),
			register: (definition: DatasetDefinition) =>
				registrations.datasets.register(definition),
		},
		seo: {
			indexing: services.indexing ?? unavailable("seo", ["indexing"]).indexing,
			site: services.site ?? unavailable("seo", ["site"]).site,
			registerSitemapSource: (source: SitemapSource) =>
				registrations.sitemap.register(source),
		},
		views: {
			define: (lang: string, definition: ViewDefinition) =>
				registrations.views.define(lang, definition),
		},
		live: registrations.live,
	} as unknown as ServerContext;
}

/**
 * The plugin's settings as its context has them: a write is made by the plugin (its audit entries name
 * the plugin as the actor), and the handle takes the values the plugin declared.
 */
export function pluginSettings(
	id: PluginId,
	store: SettingsStore,
): ServerContext["settings"] {
	const handle = (scope: SettingsScope) => ({
		get: () => scope.get(),
		set: (patch: Record<string, unknown>) =>
			scope.set(patch, { actor: { kind: "plugin", id } }),
	});
	return {
		global: handle(store.global),
		user: (userId: string) => handle(store.user(userId)),
		type: (typeId: string) => handle(store.type(typeId)),
	} as unknown as ServerContext["settings"];
}
