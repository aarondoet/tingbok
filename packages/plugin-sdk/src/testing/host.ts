/*
 * `createTestHost`: runs a set of plugins in process, over a real PostgreSQL, with the same runtime as
 * the app. Resolution, the schemas and their grants, the server setup, the hooks, the settings and the
 * registrations are the shared code of `@tingbok/plugin-sdk/runtime` and `/runtime/server`; only the
 * host's services that this testkit does not model (the audit log, storage, protocols, the queue and
 * the bus) are absent, and a plugin using them gets the same "unavailable" error as in the app.
 */
import postgres, { type Sql } from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import type { ClientEntry } from "../plugin/define-client.ts";
import type { ServerEntry } from "../plugin/define.ts";
import type { IdentityAssign } from "../syntax/types.ts";
import type {
	ActionDeclarations,
	CacheOptions,
	OutboundHttp,
	ProtocolReader,
	RouteResource,
	AgendaEntry,
	ProtocolSummary,
	Secrets,
	ServerContext,
	SettingsSchemas,
	UserRecord,
	Users,
} from "../plugin/context.ts";
import type {
	ProtocolStatus,
	SyntaxNode,
	SyntaxRoot,
} from "../syntax/types.ts";
import { AccessDenied } from "../plugin/errors.ts";
import type { PluginId } from "../plugin/id.ts";
import type { PluginManifest } from "../plugin/manifest.ts";
import type { AttachmentInfo, Attachments } from "../plugin/attachments.ts";
import type { ProtocolAccessRight } from "../plugin/protocol-writes.ts";
import type { Rules } from "../plugin/rules.ts";
import type { ViewRequest } from "../plugin/views.ts";
import type { LiveParams } from "../plugin/live.ts";
import type { Logger, LogFields } from "../log/index.ts";
import {
	actingContext,
	type ActorRef,
	createActing,
} from "../runtime/acting.ts";
import {
	createHookEngine,
	dependenciesFrom,
	type HookEngine,
	pointModesFrom,
} from "../runtime/hooks.ts";
import { requireProtocolAccess } from "../runtime/protocol-access.ts";
import { createProtocolDraft } from "../runtime/protocol-draft.ts";
import { testDraftEngine, withoutInternalItems } from "./draft-engine.ts";
import { PluginRegistry, type Resolution } from "../runtime/registry.ts";
import {
	type Field,
	SettingsSchemaError,
	type SettingsIssue,
	settingsFields,
	type Values,
	applyPatch,
} from "../runtime/settings-schema.ts";
import {
	buildServerContext,
	type SettingsScope,
	type SettingsStore,
	pluginSettings,
} from "../runtime/server-context.ts";
import { rulesStartedBy, triggerOf } from "../runtime/rules.ts";
import { ServerPlugins, setUpServers } from "../runtime/server-setup.ts";
import {
	pluginPassword,
	emitInPluginOutbox,
	OUTBOX_TABLE,
	pluginSchemaName,
	PluginDatabaseError,
	provisionPluginSchema,
	type PluginDb,
	type ProvisionResult,
} from "../runtime/database.ts";
import {
	createRegistrations,
	type RegisteredAction,
	type DatasetSource,
	type RegisteredAvailability,
	type RegisteredDataset,
	type RegisteredRoute,
	type Registrations,
} from "../runtime/registrations.ts";
import {
	createDatasetConsumer,
	createDatasetRunner,
	type DatasetRunner,
} from "../runtime/datasets.ts";
import type { DatasetDefinition } from "../plugin/datasets.ts";
import type { I18nKey } from "../i18n/types.ts";
import { FakeClock } from "./clock.ts";
import { Temporal } from "../time/index.ts";
import * as v from "valibot";

/** A plugin as the testkit installs it: its manifest, its server and client entries, its migrations. */
export interface TestPlugin {
	manifest: PluginManifest;
	/** The default export of the plugin's `server.ts`, when it has one. */
	server?: ServerEntry<SettingsSchemas, unknown, ActionDeclarations>;
	/** The default export of the plugin's `client.ts`, when it has one. */
	client?: ClientEntry<unknown>;
	/** The absolute path of the plugin's Drizzle migrations folder, when it has one. */
	migrations?: string;
}

/** The connection of a scratch database: the caller creates it (see `databaseFromEnv`). */
export interface TestDatabaseConfig {
	host: string;
	port: number;
	database: string;
	/** A login that may create roles and schemas (the migrating login of the app). */
	user: string;
	password: string;
	ssl: postgres.Options<Record<string, never>>["ssl"];
}

export interface TestHostOptions {
	plugins: readonly TestPlugin[];
	/** The plugins the admin has enabled. Default: every plugin. */
	enabled?: readonly PluginId[];
	/** Global settings values per plugin, validated by the plugin's global schema. */
	settings?: Readonly<Partial<Record<PluginId, Values>>>;
	database: TestDatabaseConfig;
	/** The 32-byte key the plugin role passwords are derived from. Default: a fixed test key. */
	settingsKey?: Uint8Array;
	clock?: FakeClock;
	/** The instance time zone. Default: UTC. */
	timeZone?: string;
	/** The languages of the instance (`ctx.languages`); English and German by default. */
	languages?: readonly string[];
	/** The instance base URL. Default: `http://localhost`. */
	baseUrl?: string;
	/** The site's name (`ctx.seo.site`). Default: `Tingbok`. */
	siteName?: string;
	/** The accounts `ctx.users` serves. Without them the directory is empty. */
	users?: readonly UserRecord[];
	/** The groups of each account, for `ctx.permissions.allows` (a group check). Without them nobody is in a group. */
	userGroups?: Readonly<Record<string, readonly string[]>>;
	/**
	 * The protocols `ctx.protocols` serves. Without them the reader is unavailable, as for a host that
	 * does not model protocols. The system reads and writes everything. Every account reads the public version of
	 * every protocol; `protocolAccess` names the ones with more. An anonymous visitor reads the published
	 * protocols of the `types` that allow anonymous reading.
	 */
	protocols?: readonly TestProtocol[];
	/**
	 * The accounts that may read the internal parts of the protocols, and the ones that may edit them (editors
	 * read internal parts as well), by user id. Without it no account may do either.
	 */
	protocolAccess?: {
		internal?: readonly string[];
		edit?: readonly string[];
	};
	/**
	 * The meeting types `ctx.types` serves: their readers (for a calendar audience) and recurrence. Without them the
	 * reader is unavailable, as for a host that does not model meeting types.
	 */
	types?: readonly TestType[];
	/**
	 * The programs of each plugin (`ctx.binaries`), by name with their paths. `fetchBinaries` of
	 * `@tingbok/plugin-sdk/tooling` fetches those a package.json names. Without them the service is unavailable.
	 */
	binaries?: Readonly<
		Partial<Record<PluginId, Readonly<Record<string, string>>>>
	>;
	/** The rules `ctx.rules.fire` can start (see `TestHost.ruleStarts`); none without it. */
	rules?: readonly TestRule[];
	/**
	 * The Markdown-to-plain-text service (`ctx.text`). Without it the service is unavailable, as on a host that
	 * does not provide it; a test passes the host's own converter.
	 */
	text?: ServerContext["text"];
	/**
	 * Core's datasets (`core/<name>`), for a plugin that calls every dataset of the instance (`datasetAccess`).
	 * Their handlers run in a transaction of the migrating login. Without them there are only the plugins' datasets.
	 */
	coreDatasets?: readonly DatasetDefinition[];
	/**
	 * Answers `ctx.permissions.allows` for a test that needs a refusal. The testkit has no policy rules, so by
	 * default every signed-in user holds every permission; a `false` answer here refuses the check.
	 */
	permits?: (
		actor: { kind: "user" | "token" | "system" | "anonymous"; id?: string },
		permission: string,
		/** What the question was about, when it named a protocol or a meeting type. */
		resource?: RouteResource,
	) => boolean;
}

/** A meeting type of the testkit: its readers (default: everyone signed in) and, optionally, its recurrence. */
export interface TestType {
	id: string;
	name: string;
	shortName?: string;
	recurrence?: { rrule: string; dtstart: string; exdates?: readonly string[] };
	readers?: { everyone: boolean; groups: readonly string[] };
	/** Whether anonymous visitors may read its published protocols (`ctx.protocols.getType`). Default: no. */
	anonymousRead?: boolean;
	/** The accounts that may read its internal parts, by user id, for `ctx.types.readable`. Default: every caller. */
	internalReaders?: readonly string[];
}

/** A protocol of the testkit: its public text and its full text (the internal version). */
export interface TestProtocol {
	id: string;
	slug?: string;
	typeId?: string;
	title?: string;
	/** The protocol's search-engine setting (`ctx.seo.indexing`); without it the instance's default, `index`. */
	indexing?: "index" | "noindex";
	/** When the protocol was published, as an ISO instant; absent for a protocol that is not published. */
	publishedAt?: string;
	/** When the protocol first became a draft, as an ISO instant. */
	draftedAt?: string;
	/** The listed date (`YYYY-MM-DD`, or with a time); one fixed day without it. */
	date?: string;
	/** The status; without it `published` when `publishedAt` is set, else `draft`. */
	status?: ProtocolStatus;
	/**
	 * The two versions of the text. `ctx.protocols.edit` works on the internal one, read line by line: the kit has
	 * no parser of the document format. The public one is then the same text without its internal agenda items.
	 */
	publicText: string;
	internalText: string;
	/**
	 * The protocol's block nodes, for a test of a plugin's blocks. Without them the reader serves no tree, and a
	 * block write changes nothing. With them the tree holds the public blocks, and a write changes the block it matches.
	 */
	blocks?: TestBlock[];
	/**
	 * The protocol's whole tree (the internal version), for a plugin whose nodes are more than blocks. It
	 * takes the place of `blocks`; the public version leaves the internal nodes out.
	 */
	tree?: SyntaxRoot;
	/** The agenda `readAgenda` serves; without it, the level-2 headings of the internal text. */
	agenda?: AgendaEntry[];
	/**
	 * The PDFs kept when the protocol was published, by version, for a plugin that reads their content or needs them to
	 * be the stored ones. Without it `exportPdf` serves a marked stand-in; with it, a version left out is not stored.
	 */
	pdfs?: Partial<Record<"public" | "internal", Uint8Array>>;
	/** The files `readStoredExport` serves, by kind: the text of each. */
	storedExports?: Record<string, string>;
	/** The attachments `ctx.attachments` serves. */
	attachments?: TestAttachment[];
}

/** An attachment of a testkit protocol: a text file without content unless the test says more. */
export interface TestAttachment {
	id: string;
	name: string;
	access: "public" | "internal";
	mime?: string;
	content?: string | Uint8Array;
}

/** A block of a testkit protocol: its owner and name, its front matter and its Markdown body. */
export interface TestBlock {
	pluginId: string;
	lang: string;
	access: "public" | "internal";
	data: Record<string, unknown>;
	body: string;
}

/** The date every fake protocol is held on (the summaries serve one date). */
const FAKE_PROTOCOL_DATE = Temporal.PlainDate.from("2026-01-05");

/** A recorded `after` event: what the engine emitted in a transaction. */
export interface RecordedEvent {
	id: string;
	name: string;
	payload: unknown;
}

/** A rule of a meeting type that waits for a plugin's trigger. In the test host it is a rule of every type. */
export interface TestRule {
	id: string;
	/** The trigger's id, `<plugin>/<name>`. */
	trigger: string;
	/** What the rule chooses about the trigger; the schema's defaults without it. */
	config?: Record<string, unknown>;
}

/** A rule that a plugin's `ctx.rules.fire` started. */
export interface RecordedRuleStart {
	rule: string;
	protocolId: string;
	key: string;
}

/** A job a plugin enqueued: its registered name (`<plugin>/<job>`) and its payload. */
export interface RecordedJob {
	name: string;
	payload: unknown;
	/** The job's singleton key, when it was enqueued with one. */
	key?: string;
}

/** A call of `ctx.protocols.appendToItem` a plugin made, and who it acted for. */
export type RecordedItemAppend = Parameters<
	ProtocolReader["appendToItem"]
>[0] & { actor: ActorRef };

/** A call of `ctx.protocols.editBlocks` a plugin made, and who it acted for. The change is kept for the test to run. */
export interface RecordedBlockWrite {
	protocolId: string;
	lang: string;
	actor: ActorRef;
	change: (block: {
		readonly data: Readonly<Record<string, unknown>>;
		readonly body: string;
	}) =>
		| {
				readonly data?: Readonly<Record<string, unknown>>;
				readonly body?: string;
		  }
		| undefined;
}

/** A purge of a dataset that changed something (the app audits it as `core:dataset.purged`). */
export interface RecordedPurge {
	plugin: PluginId;
	dataset: string;
	count: number;
}

/** A line the testkit's logger recorded. */
export interface LogEntry {
	level: "debug" | "info" | "warn" | "error";
	details: unknown;
	message: string;
}

/** A topic a plugin defined with `ctx.live`. */
export interface TestLiveTopic {
	/** The full name, `<plugin>/<topic>`. */
	topic: string;
	public: boolean;
	/** Whether a reader may listen; params that the topic's schema refuses are refused as well. */
	allow(params: LiveParams, reader: ActorRef): Promise<boolean>;
}

/** A change that a plugin told the open pages about (`ctx.live.notify`). */
export interface RecordedLiveChange {
	topic: string;
	params: Record<string, string | number | boolean>;
}

/** The loader of a plugin's block type (`ctx.views`), run for the reader of the page. */
export interface TestView {
	lang: string;
	load(request: ViewRequest, reader: ActorRef): Promise<readonly unknown[]>;
}

export interface TestHost {
	readonly resolution: Resolution;
	/** The plugins that run, dependencies first. */
	readonly order: readonly PluginId[];
	/** Plugins that are enabled but could not start, with the reason (provisioning or setup). */
	readonly failures: ReadonlyMap<PluginId, string>;
	readonly hooks: HookEngine<unknown>;
	readonly events: readonly RecordedEvent[];
	/** The jobs the plugins enqueued. The queue does not run them: a test asserts on what was queued. */
	readonly enqueued: readonly RecordedJob[];
	/** The block writes the plugins made (`ctx.protocols.editBlocks`). The testkit keeps no document, so none changes. */
	readonly blockWrites: readonly RecordedBlockWrite[];
	/** The appends to agenda items the plugins asked for, in order. */
	readonly itemAppends: readonly RecordedItemAppend[];
	readonly logs: readonly LogEntry[];
	readonly clock: FakeClock;
	/** Exports of a plugin whose setup ran (undefined when it is not running). */
	exportsOf(id: PluginId): unknown;
	/** The settings store of a plugin whose setup ran, so a test can set a meeting type's values (`type(id).set`). */
	settingsOf(id: PluginId): SettingsStore | undefined;
	/** A registered action of a running plugin. Its handler runs for the `actor` of the context it is given. */
	action(id: PluginId, name: string): RegisteredAction | undefined;
	/** Runs `fn` for an actor, as the host does for the caller of an action: for a test of a plugin's exports. */
	as<T>(actor: ActorRef, fn: () => T): T;
	/**
	 * Lets a user confirm that it is them (`ctx.auth.confirmedUntil`), as if they signed in again now. It counts for 5
	 * minutes of `clock`, in every action of that user.
	 */
	confirmIdentity(userId: string): void;
	/** The server identity handler a running plugin registered, which answers the ID pass of its namespace. */
	identityAssign(id: PluginId): IdentityAssign | undefined;
	/** The availability predicates of the running plugins, keyed `<plugin>/<name>` (the root layout asks them). */
	availabilityPredicates(): RegisteredAvailability[];
	/**
	 * The datasets of the running plugins (`ctx.datasets`), through the runner the app uses: each handler runs
	 * in a transaction on its plugin's connection, and dry runs are rolled back.
	 */
	readonly datasets: DatasetRunner;
	/** The rules the plugins started through `ctx.rules.fire`, of those the test gave (`rules`). */
	readonly ruleStarts: readonly RecordedRuleStart[];
	/** The changes the plugins told open pages about (`ctx.live.notify`); the testkit has no pages. */
	readonly liveChanges: readonly RecordedLiveChange[];
	/** The purges the plugins made through `ctx.datasets`, which the app audits. */
	readonly purges: readonly RecordedPurge[];
	/**
	 * The actions, routes, block views and live topics a running plugin registered. The handlers run for the
	 * `actor` of their context, and a view and a topic answer for the `reader` they are given.
	 */
	surfaces(id: PluginId): {
		actions: RegisteredAction[];
		routes: RegisteredRoute[];
		views: TestView[];
		live: TestLiveTopic[];
	};
	/** The access a consumer gets to other plugins' exports (the consumer's declared range applies). */
	access(consumer: PluginId): ReturnType<ServerPlugins["access"]>;
	/** A plugin's own database handle, connected as its role on its schema. */
	db(id: PluginId): PluginDb;
	/** A connection as the migrating login to the scratch database (for isolation checks). */
	readonly admin: Sql;
	/** Runs the plugin's provisioning again, as the app does on every start: a second run applies nothing. */
	reprovision(id: PluginId): Promise<ProvisionResult>;
	/** Runs a job a plugin defined, as the queue would (its `<plugin>/<job>` name and payload). */
	runJob(id: PluginId, name: string, payload?: unknown): Promise<void>;
	/** Runs every `after` handler once for each recorded event whose name it listens to. */
	deliverEvents(): Promise<void>;
	close(): Promise<void>;
}

/**
 * A message reference whose text is its key. The testkit is loaded by plain Node, where the compiled messages
 * do not resolve, and tests compare reasons by their key.
 */
function keyReference(key: string): I18nKey {
	return Object.assign(() => key, { key, parts: () => [key] }) as I18nKey;
}

/** What the host answers to somebody without the permission. */
function refused(what: string): never {
	throw new AccessDenied(what);
}

/**
 * `ctx.types` over fixed meeting types. The testkit has no policy: every type is listed for every caller, unless it
 * names its `internalReaders`.
 */
function fakeTypeReader(
	types: readonly TestType[],
	actor: () => ActorRef,
): ServerContext["types"] {
	return {
		readable: async ({ level = "internal" } = {}) =>
			types
				.filter(
					({ internalReaders }) =>
						level === "public" ||
						internalReaders === undefined ||
						actor().kind === "system" ||
						internalReaders.includes(actor().id ?? ""),
				)
				.map((type) => ({
					id: type.id,
					name: type.name,
					shortName: type.shortName ?? type.name,
					...(type.recurrence === undefined
						? {}
						: { recurrence: type.recurrence }),
				})),
		readers: async (typeId) => {
			if (actor().kind !== "system")
				refused("only the system reads the groups");
			const type = types.find((candidate) => candidate.id === typeId);
			if (type === undefined) return undefined;
			return type.readers
				? { everyone: type.readers.everyone, groups: [...type.readers.groups] }
				: { everyone: true, groups: [] };
		},
	};
}

/** `ctx.seo` over the fixed protocols: what the host registers from a plugin is not modelled, only what it reads. */
function fakeSeo(
	siteName: string,
	protocols: readonly TestProtocol[],
): Pick<ServerContext["seo"], "indexing" | "site"> {
	return {
		site: async () => ({ name: siteName }),
		indexing: async (page) => {
			if (page.kind === "plugin-page")
				return { index: true, source: "instance" };
			const found = protocols.find(({ id }) => id === page.protocolId);
			if (found === undefined) return { index: false, source: "protocol" };
			return found.indexing === undefined
				? { index: true, source: "instance" }
				: { index: found.indexing === "index", source: "protocol" };
		},
	};
}

/** Whether an anonymous visitor may read a fake protocol: published, of a type that allows anonymous reading. */
function isPublic(found: ProtocolSummary, types: readonly TestType[]): boolean {
	return (
		found.status === "published" &&
		types.some(
			(type) => type.id === found.typeId && type.anonymousRead === true,
		)
	);
}

/** What whoever a plugin acts for may do with a fake protocol. */
interface FakeRights {
	actor(): ActorRef;
	read(found: ProtocolSummary): boolean;
	internal(): boolean;
	edit(): boolean;
	/** Refuses a system-level write that the plugin's manifest does not declare. */
	demand(right: ProtocolAccessRight): void;
}

/** A copy of a tree without its internal nodes, as the public version is read. */
function publicNodes<T extends SyntaxNode>(node: T): T {
	return node.children === undefined
		? node
		: {
				...node,
				children: node.children
					.filter((child) => child.access !== "internal")
					.map(publicNodes),
			};
}

/** What became of the protocols of a test host, for all its plugins. The protocols the test gave stay as they are. */
interface FakeProtocolState {
	/** The texts and the status a plugin changed, by protocol. */
	readonly changed: Map<
		string,
		{
			internalText?: string;
			publicText?: string;
			status?: ProtocolStatus;
			publishedAt?: string;
		}
	>;
	/** The protocols plugins created, by their id, and the origin keys that name them. */
	readonly created: Map<string, { typeId: string; slug: string }>;
	readonly byOrigin: Map<string, string>;
	/** The highest number issued in each identity namespace. */
	readonly issued: Map<string, number>;
	/** The attachments by protocol, once a plugin changed them. */
	readonly attachments: Map<string, TestAttachment[]>;
	/** How many were created, for their ids. */
	count: number;
}

/** The date a front matter holds, as the host reads it. */
function dateIn(value: unknown): Temporal.PlainDate | Temporal.PlainDateTime {
	const text = String(value).replace(" ", "T");
	return text.includes("T")
		? Temporal.PlainDateTime.from(text)
		: Temporal.PlainDate.from(text);
}

/** `ctx.protocols` over fixed protocols, with the host's rules: what the reader may not see is left out. */
function fakeProtocolReader(
	rights: FakeRights,
	given: readonly TestProtocol[],
	state: FakeProtocolState,
	{
		blockWrites,
		itemAppends,
	}: { blockWrites: RecordedBlockWrite[]; itemAppends: RecordedItemAppend[] },
	types: readonly TestType[],
	now: () => Temporal.Instant,
): {
	reader: ProtocolReader;
	attachments: Attachments;
	summary(id: string): ProtocolSummary | undefined;
} {
	/** A protocol as it is now: as the test gave it or a plugin created it, with what plugins changed. */
	const find = (id: string): TestProtocol | undefined => {
		const created = state.created.get(id);
		const base =
			given.find((p) => p.id === id) ??
			(created && {
				id,
				...created,
				status: "planned" as const,
				publicText: "",
				internalText: "",
			});
		const changed = state.changed.get(id);
		return base && changed ? { ...base, ...changed } : base;
	};
	const ids = () => [...given.map((p) => p.id), ...state.created.keys()];
	const changeText = (id: string, internalText: string) =>
		state.changed.set(id, {
			...state.changed.get(id),
			internalText,
			publicText: withoutInternalItems(internalText),
		});
	const summary = (id: string): ProtocolSummary | undefined => {
		const found = find(id);
		if (!found) return undefined;
		const date = state.created.has(id)
			? dateIn(testDraftEngine.frontMatter(found.internalText).date)
			: found.date === undefined
				? FAKE_PROTOCOL_DATE
				: dateIn(found.date);
		return {
			id,
			slug: found.slug ?? id,
			typeId: found.typeId ?? "",
			...(found.title !== undefined ? { title: found.title } : {}),
			date,
			status:
				found.status ??
				(found.publishedAt === undefined ? "draft" : "published"),
			hasInternal: found.internalText !== found.publicText,
			...(found.publishedAt !== undefined
				? { publishedAt: Temporal.Instant.from(found.publishedAt) }
				: {}),
			...(found.draftedAt !== undefined
				? { draftedAt: Temporal.Instant.from(found.draftedAt) }
				: {}),
		};
	};
	/** The summary, when the reader may see the protocol. */
	const readable = (id: string): ProtocolSummary | undefined => {
		const found = summary(id);
		return found !== undefined && rights.read(found) ? found : undefined;
	};
	/** Whether the internal version is read: asked for or by default, as the host decides it. */
	const internalVersion = (version?: "public" | "internal"): boolean => {
		if (version === "internal" && !rights.internal()) {
			refused("the internal version needs read-internal");
		}
		return version !== "public" && rights.internal();
	};
	const writable = (right: ProtocolAccessRight): void => {
		rights.demand(right);
		if (!rights.edit()) refused("a write needs edit");
	};
	/** The protocol a write names, unless it is published. */
	const open = (id: string): TestProtocol => {
		const found = find(id);
		if (found === undefined) throw new Error(`There is no protocol ${id}`);
		if (summary(id)!.status === "published") {
			throw new Error(`The protocol ${id} is published and cannot be changed`);
		}
		return found;
	};
	const move = (id: string, to: ProtocolStatus, publishedAt?: string) =>
		state.changed.set(id, {
			...state.changed.get(id),
			status: to,
			publishedAt,
		});
	/** Moves a protocol whose status allows it. */
	const step = (
		id: string,
		from: readonly ProtocolStatus[],
		to: ProtocolStatus,
		publishedAt?: string,
	) => {
		const status = summary(id)?.status;
		if (status === undefined || !from.includes(status)) {
			throw new Error(
				`The protocol ${id} is ${status ?? "missing"} and cannot become ${to}`,
			);
		}
		move(id, to, publishedAt);
	};
	const reader: ProtocolReader = {
		get: async (id) => readable(id),
		getBySlug: async (slug) => {
			const id = ids().find((id) => summary(id)!.slug === slug);
			return id === undefined ? undefined : readable(id);
		},
		readText: async (id, { version }) => {
			const internal = internalVersion(version);
			if (readable(id) === undefined) return undefined;
			const found = find(id)!;
			return internal ? found.internalText : found.publicText;
		},
		// The testkit has no parser: a fake protocol without blocks has no tree, and a block write changes nothing. The blocks of a fake protocol form its tree: the public version serves the public blocks,
		// the internal version every block, as the real tree does.
		readTree: async (id, { version }) => {
			const internal = internalVersion(version);
			const found = readable(id) && find(id);
			if (found?.tree !== undefined) {
				return internal ? found.tree : publicNodes(found.tree);
			}
			if (found === undefined || found.blocks === undefined) return undefined;
			return {
				type: "root",
				access: "public",
				children: found.blocks
					.filter((block) => internal || block.access === "public")
					.map((block) => ({
						type: "block",
						access: block.access,
						lang: block.lang,
						pluginId: block.pluginId,
						frontMatter: { source: "", line: 1, data: block.data },
						body: block.body,
					})),
			};
		},
		// An account that edits reads the internal parts here, so the draft may show them.
		edit: async ({ protocolId, change }) => {
			writable("edit");
			const before = open(protocolId).internalText;
			const draft = createProtocolDraft(testDraftEngine, before);
			change(draft);
			if (draft.text === before) return { changed: false };
			changeText(protocolId, draft.text);
			return { changed: true };
		},
		// Every namespace has an owner here, and its IDs start at 1001.
		issueIds: async ({ protocolId, namespace, count }) => {
			writable("edit");
			open(protocolId);
			const issued = state.issued.get(namespace) ?? 1000;
			state.issued.set(namespace, issued + count);
			return Array.from(
				{ length: count },
				(_, index) => `${namespace}-${issued + index + 1}`,
			);
		},
		editFrontMatter: async ({ protocolId: id, key, change }) => {
			writable("edit");
			const source = find(id)?.internalText;
			if (source === undefined) return { changed: false };
			const before = testDraftEngine.frontMatter(source)[key];
			const next = change(before);
			if (JSON.stringify(next) === JSON.stringify(before)) {
				return { changed: false };
			}
			changeText(id, testDraftEngine.withFrontMatter(source, key, next));
			return { changed: true };
		},
		editBlocks: async ({ protocolId, lang, change }) => {
			writable("edit");
			blockWrites.push({ protocolId, lang, actor: rights.actor(), change });
			let changed = false;
			for (const block of find(protocolId)?.blocks ?? []) {
				if (block.lang !== lang || block.access !== "public") continue;
				const update = change({ data: block.data, body: block.body });
				if (update === undefined) continue;
				Object.assign(block, update);
				changed = true;
			}
			return { changed };
		},
		readAgenda: async (id) =>
			readable(id) === undefined
				? undefined
				: (find(id)!.agenda ??
					testDraftEngine
						.sections(find(id)!.internalText)
						.map(({ anchor, title, internal }, position) => ({
							position,
							anchor,
							title: internal ? "" : title,
							internal,
						}))),
		// The testkit has no document store: an append is recorded, and its text is not added.
		appendToItem: async (input) => {
			writable("edit");
			itemAppends.push({ ...input, actor: rights.actor() });
			return { changed: true };
		},
		// A type is known when the test gives it or a fake protocol names it.
		getType: async (typeId) => {
			const type = types.find((candidate) => candidate.id === typeId);
			if (
				type === undefined &&
				!given.some((protocol) => protocol.typeId === typeId)
			) {
				return undefined;
			}
			const name = type?.name ?? typeId;
			return {
				id: typeId,
				name,
				shortName: type?.shortName ?? name,
				anonymousRead: type?.anonymousRead === true,
			};
		},
		// The testkit renders no real PDF: a fake protocol exports a marked stand-in, and an internal version
		// only to a reader of it. Unlike a read, an export refuses a reader of nothing, as the host's does.
		exportPdf: async ({ protocolId: id, version, blockRef }) => {
			const found = find(id);
			if (!found) return undefined;
			if (readable(id) === undefined) refused("an export needs read");
			if (version === "internal") internalVersion(version);
			const suffix = blockRef === undefined ? "" : `-${blockRef}`;
			const kept =
				blockRef === undefined && summary(id)!.status === "published";
			const given = found.pdfs?.[version ?? "public"];
			return {
				bytes:
					(kept ? given : undefined) ??
					new TextEncoder().encode(
						`%PDF-fake ${version ?? "public"} ${id}${suffix}`,
					),
				filename: `${found.slug ?? id}${suffix}.pdf`,
				stored: kept && (found.pdfs === undefined || given !== undefined),
			};
		},
		// The testkit has no templates: the page shows the text of the version, or names the block.
		exportHtml: async ({
			protocolId: id,
			version = "public",
			blockRef,
			locale = "en",
		}) => {
			const found = find(id);
			if (!found) return undefined;
			if (readable(id) === undefined) refused("an export needs read");
			const text = internalVersion(version)
				? found.internalText
				: found.publicText;
			const name =
				blockRef === undefined
					? (found.slug ?? id)
					: `${found.slug ?? id}-${blockRef}`;
			return {
				html: `<!doctype html><html lang="${locale}"><head><title>${name}</title></head><body><p>${blockRef ?? text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</p></body></html>`,
				filename: `${name}.html`,
			};
		},
		readStoredExport: async ({ protocolId: id, kind }) => {
			const found = find(id);
			const text = found?.storedExports?.[kind];
			if (text === undefined) return undefined;
			if (readable(id) === undefined) refused("an export needs read");
			return {
				bytes: new TextEncoder().encode(text),
				filename: `${found!.slug ?? id}.pdf`,
			};
		},
		listIds: async ({ after, limit }) =>
			ids()
				.filter((id) => readable(id) !== undefined)
				.filter((id) => after === undefined || id > after)
				.slice(0, limit),
		find: async ({
			typeId,
			status,
			dateFrom,
			dateTo,
			publicOnly = false,
			order = "date",
			after,
			limit,
		}) => {
			if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
				throw new RangeError("limit must be 1 to 200");
			}
			const byPublish = order === "published";
			const matching: { summary: ProtocolSummary; key: string }[] = [];
			for (const id of ids()) {
				const summary = readable(id);
				if (summary === undefined) continue;
				// The listed day as the host compares it: the first ten characters of the ISO form.
				const listed = summary.date.toString().slice(0, 10);
				if (byPublish && summary.publishedAt === undefined) continue;
				if (publicOnly && !isPublic(summary, types)) continue;
				if (
					(typeId === undefined || summary.typeId === typeId) &&
					(status === undefined || summary.status === status) &&
					(dateFrom === undefined || listed >= dateFrom.toString()) &&
					(dateTo === undefined || listed <= dateTo.toString())
				) {
					// The order by publish time has nine decimals, so that the text sorts as the time does.
					const at = summary.publishedAt?.toString({
						fractionalSecondDigits: 9,
					});
					matching.push({ summary, key: `${byPublish ? at : listed}|${id}` });
				}
			}
			const direction = byPublish ? -1 : 1;
			const ordered = matching
				.sort((a, b) => (a.key < b.key ? -direction : direction))
				.filter(
					({ key }) =>
						after === undefined || (byPublish ? key < after : key > after),
				);
			const page = ordered.slice(0, limit);
			const last = page[page.length - 1];
			return {
				protocols: page.map((row) => row.summary),
				...(ordered.length > limit ? { next: last!.key } : {}),
			};
		},
		// A protocol is remembered by its origin key: a second create with the key returns the first one.
		create: async ({
			originKey,
			typeId,
			date,
			frontMatter = {},
			agenda = [],
			markdown,
		}) => {
			writable("create");
			const known = originKey && state.byOrigin.get(originKey);
			if (known) return { protocolId: known, created: false };
			state.count += 1;
			const protocolId = `planned-${state.count}`;
			if (originKey !== undefined) state.byOrigin.set(originKey, protocolId);
			const day = date.toString().replace("T", " ");
			state.created.set(protocolId, {
				typeId,
				slug: `${protocolId}-${day.slice(0, 10)}`,
			});
			const text =
				markdown ?? agenda.map((title) => `## ${title}\n`).join("\n");
			changeText(
				protocolId,
				[
					"---",
					`date: ${day.slice(0, 16)}`,
					...Object.entries(frontMatter).flatMap(([key, value]) =>
						value === undefined ? [] : [`${key}: ${JSON.stringify(value)}`],
					),
					"---",
					"",
					text,
				].join("\n"),
			);
			return { protocolId, created: true };
		},
		deletePlanned: async (protocolId) => {
			writable("create");
			// Only what a plugin created: the given protocols are the test's own.
			const deleted =
				summary(protocolId)?.status === "planned" &&
				state.created.delete(protocolId);
			if (!deleted) return { deleted };
			state.changed.delete(protocolId);
			for (const [key, id] of state.byOrigin) {
				if (id === protocolId) state.byOrigin.delete(key);
			}
			return { deleted: true };
		},
		// The status alone moves: the testkit compiles, checks and renders nothing.
		changeStatus: async ({ protocolId, to }) => {
			writable("lifecycle");
			step(
				protocolId,
				to === "draft" ? ["in-progress", "draft"] : ["planned", "draft"],
				to,
			);
		},
		publish: async ({ protocolId }) => {
			writable("lifecycle");
			step(protocolId, ["draft"], "published", now().toString());
		},
		unpublish: async (protocolId) => {
			writable("lifecycle");
			step(protocolId, ["published"], "draft");
		},
	};
	const filesOf = (id: string): TestAttachment[] =>
		state.attachments.get(id) ?? find(id)?.attachments ?? [];
	const visible = (id: string): TestAttachment[] =>
		readable(id) === undefined
			? []
			: filesOf(id).filter(
					({ access }) => access === "public" || rights.internal(),
				);
	// The host's limits for types and sizes are an admin's setting, which the testkit does not have.
	const attachments: Attachments = {
		list: async (id) =>
			visible(id)
				.map(attachmentInfo)
				.sort((a, b) => (a.name < b.name ? -1 : 1)),
		read: async (id, attachmentId) => {
			const found = visible(id).find((file) => file.id === attachmentId);
			return (
				found && { ...attachmentInfo(found), body: streamOf(bytesOf(found)) }
			);
		},
		add: async ({ protocolId, name, access, mime, body, renameIfTaken }) => {
			writable("attachments");
			open(protocolId);
			const content = await wholeOf(body);
			const present = filesOf(protocolId);
			const taken = (candidate: string) =>
				present.some(
					(file) => file.name.toLowerCase() === candidate.toLowerCase(),
				);
			let free = name;
			for (let n = 2; taken(free); n += 1) {
				if (!renameIfTaken) {
					throw new Error(`The protocol ${protocolId} has a file ${name}`);
				}
				free = name.replace(/(\.[^.]*)?$/, (extension) => `-${n}${extension}`);
			}
			state.count += 1;
			const id = `attachment-${state.count}`;
			const file = { id, name: free, access, mime, content };
			state.attachments.set(protocolId, [...present, file]);
			return attachmentInfo(file);
		},
		remove: async (protocolId, attachmentId) => {
			writable("attachments");
			open(protocolId);
			const present = filesOf(protocolId);
			const left = present.filter((file) => file.id !== attachmentId);
			state.attachments.set(protocolId, left);
			return left.length < present.length;
		},
	};
	return { reader, attachments, summary };
}

/** The content of a testkit attachment. */
function bytesOf({ content = "" }: TestAttachment): Uint8Array {
	return typeof content === "string"
		? new TextEncoder().encode(content)
		: content;
}

/** What a plugin sees of a testkit attachment. */
function attachmentInfo(file: TestAttachment): AttachmentInfo {
	const { id, name, access, mime = "text/plain" } = file;
	return { id, name, access, mime, size: bytesOf(file).byteLength };
}

/** The bytes a plugin hands over, whole or as a stream. */
async function wholeOf(
	body: Uint8Array | AsyncIterable<Uint8Array>,
): Promise<Uint8Array> {
	if (body instanceof Uint8Array) return new Uint8Array(body);
	const chunks: Uint8Array[] = [];
	for await (const chunk of body) chunks.push(chunk);
	return new Uint8Array(Buffer.concat(chunks));
}

/** `ctx.protocols` over fixed protocols, and the access checks that go with them (`ctx.access`). */
function fakeProtocolServices(
	{
		protocols = [],
		types = [],
		protocolAccess: { internal = [], edit = [] } = {},
	}: Pick<TestHostOptions, "protocols" | "types" | "protocolAccess">,
	recorded: {
		blockWrites: RecordedBlockWrite[];
		itemAppends: RecordedItemAppend[];
		state: FakeProtocolState;
	},
	actor: () => ActorRef,
	manifest: Pick<PluginManifest, "id" | "protocolAccess">,
	now: () => Temporal.Instant,
): Pick<ServerContext, "protocols" | "attachments" | "access"> {
	const may = (accounts: readonly string[]) => {
		const { kind, id } = actor();
		return (
			kind === "system" ||
			(kind === "user" && id !== undefined && accounts.includes(id))
		);
	};
	const rights: FakeRights = {
		actor,
		read: (found) => actor().kind !== "anonymous" || isPublic(found, types),
		internal: () => may([...internal, ...edit]),
		edit: () => may(edit),
		demand: (right) =>
			requireProtocolAccess(
				manifest.id,
				manifest.protocolAccess,
				right,
				actor(),
			),
	};
	const { reader, attachments, summary } = fakeProtocolReader(
		rights,
		protocols,
		recorded.state,
		recorded,
		types,
		now,
	);
	const known = async (protocolId: string, allowed: () => boolean) =>
		summary(protocolId) !== undefined && allowed();
	return {
		protocols: reader,
		attachments,
		access: {
			canRead: async (protocolId) =>
				(await reader.get(protocolId)) !== undefined,
			canReadInternal: (protocolId) => known(protocolId, rights.internal),
			canEdit: (protocolId) => known(protocolId, rights.edit),
		},
	};
}

/** The bytes as a stream, as the host hands out a file. */
function streamOf(data: Uint8Array): ReadableStream<Uint8Array> {
	return new ReadableStream({
		start(controller) {
			controller.enqueue(new Uint8Array(data));
			controller.close();
		},
	});
}

/** `ctx.binaries` of one plugin: the paths the test gives. */
function fakeBinaries(
	id: PluginId,
	paths: Readonly<Record<string, string>>,
): ServerContext["binaries"] {
	return {
		path(name) {
			const path = paths[name];
			if (path === undefined) {
				throw new Error(
					`The program ${name} of ${id} is not part of this build`,
				);
			}
			return path;
		},
	};
}

/**
 * `ctx.storage` of one plugin, in memory: the bytes of each key. A test restarts with an empty store, as
 * a process restart would not keep one either.
 */
function fakeStorage(): ServerContext["storage"] {
	const files = new Map<string, { data: Uint8Array; contentType: string }>();
	const info = (key: string) => {
		const { data, contentType } = files.get(key)!;
		return { key, size: data.byteLength, contentType };
	};
	return {
		put: async (
			key,
			data,
			{ contentType = "application/octet-stream" } = {},
		) => {
			files.set(key, { data: new Uint8Array(data), contentType });
		},
		get: async (key) => files.get(key)?.data,
		read: async (key) =>
			files.has(key)
				? { ...info(key), body: streamOf(files.get(key)!.data) }
				: undefined,
		list: async ({ prefix = "", after = "", limit = 100 } = {}) =>
			[...files.keys()]
				.filter((key) => key.startsWith(prefix) && key > after)
				.sort()
				.slice(0, limit)
				.map(info),
		delete: async (key) => {
			files.delete(key);
		},
	};
}

/**
 * `ctx.rateLimit` of one plugin, in memory over the testkit's clock: the same fixed windows as the host
 * (a key with another window length starts afresh), for one process.
 */
function fakeRateLimit(
	clock: () => Temporal.Instant,
): ServerContext["rateLimit"] {
	const windows = new Map<string, { start: number; count: number }>();
	return {
		consume: async ({ key, limit, windowSeconds }) => {
			const nowSeconds = Math.floor(clock().epochMilliseconds / 1000);
			const start = nowSeconds - (nowSeconds % windowSeconds);
			const current = windows.get(key);
			const count =
				current !== undefined && current.start === start
					? current.count + 1
					: 1;
			windows.set(key, { start, count });
			return {
				allowed: count <= limit,
				count,
				limit,
				remaining: Math.max(0, limit - count),
				retryAfterSeconds: Math.max(1, start + windowSeconds - nowSeconds),
			};
		},
	};
}

/** `ctx.rules` on the rules a test gives: a rule starts once per protocol and key, as in the app. */
function fakeRules(
	manifest: PluginManifest,
	rules: readonly TestRule[],
	starts: RecordedRuleStart[],
): Rules {
	return {
		async fire(firing) {
			const trigger = triggerOf(manifest, firing);
			const waiting = rules.filter((rule) => rule.trigger === firing.trigger);
			const { protocolId, key } = firing;
			for (const { id } of await rulesStartedBy(trigger, firing, waiting)) {
				const known = starts.some(
					(start) =>
						start.rule === id &&
						start.protocolId === protocolId &&
						start.key === key,
				);
				if (!known) starts.push({ rule: id, protocolId, key });
			}
		},
	};
}

/**
 * `ctx.cache` of one plugin, over the testkit's clock: the same rules as the host for one instance (a value is
 * dropped by its topics and after its time to live). An invalidation applies at once: the testkit has one
 * instance and does not wait for the transaction. A loader runs with the rights of a visitor.
 */
function fakeCache(
	clock: () => Temporal.Instant,
	asVisitor: <T>(fn: () => T) => T,
): ServerContext["cache"] {
	const entries = new Map<
		string,
		{ value: Promise<unknown>; until: Temporal.Instant; topics: string[] }
	>();
	return {
		cached<T>(
			key: string,
			loader: () => Promise<T>,
			{ invalidatedBy, ttl = { seconds: 30 } }: CacheOptions,
		): Promise<T> {
			const hit = entries.get(key);
			if (hit && Temporal.Instant.compare(clock(), hit.until) < 0) {
				return hit.value as Promise<T>;
			}
			const value = asVisitor(loader);
			entries.set(key, {
				value,
				until: clock().add(ttl),
				topics: [invalidatedBy].flat(),
			});
			value.catch(() => entries.delete(key));
			return value;
		},
		invalidate: async (_tx, topic) => {
			for (const [key, entry] of entries) {
				if (entry.topics.includes(topic)) entries.delete(key);
			}
		},
	};
}

/**
 * `ctx.permissions.allows` over fixed groups: the system passes; a user passes when no group is named, or
 * when the user holds one of them; anonymous and token actors are refused. The testkit has no policy
 * rules, so every signed-in user holds the permissions the rules would grant them.
 */
function fakePermissionsAllows(
	userGroups: Readonly<Record<string, readonly string[]>>,
	permits: TestHostOptions["permits"],
	acting: () => ActorRef,
): ServerContext["permissions"]["allows"] {
	return async ({ permission, groups = [], resource }) => {
		const actor = acting();
		if (permits?.(actor, permission, resource) === false) return false;
		if (actor.kind === "system") return true;
		if (actor.kind !== "user" || actor.id === undefined) return false;
		if (groups.length === 0) return true;
		const held = userGroups[actor.id] ?? [];
		return groups.some((group) => held.includes(group));
	};
}

/**
 * `ctx.secrets` in the testkit: a text form bound to the plugin and the scope. It is not encrypted (the
 * testkit has no instance key); it refuses a value sealed for another place, as the host does.
 */
function fakeSecrets(id: string): Secrets {
	const head = (scope: string) => `fake-secret:${id}:${scope}:`;
	return {
		seal: (plaintext, scope) =>
			`${head(scope)}${Buffer.from(plaintext, "utf8").toString("base64url")}`,
		open: (sealed, scope) => {
			if (!sealed.startsWith(head(scope))) {
				throw new Error("A sealed value does not open in this place");
			}
			return Buffer.from(
				sealed.slice(head(scope).length),
				"base64url",
			).toString("utf8");
		},
	};
}

/** `ctx.http` in the testkit: the global `fetch` with the default timeout (tests reach local servers). */
function fakeHttp(): OutboundHttp {
	return {
		fetch: (url, init = {}) => {
			const { timeoutMs = 10_000, ...rest } = init;
			return fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
		},
	};
}

/** `ctx.users` over fixed accounts: by id, by group, and a case-insensitive text search ordered by name. */
function fakeUsers(
	users: readonly UserRecord[],
	userGroups: Readonly<Record<string, readonly string[]>>,
): Users {
	return {
		get: async (id) => users.find((user) => user.id === id),
		withGroups: async (wanted) => {
			const names = new Set(wanted);
			return Object.entries(userGroups)
				.filter(([, memberOf]) => memberOf.some((name) => names.has(name)))
				.map(([id]) => id);
		},
		list: async ({ after, limit }) =>
			users
				.filter((user) => after === undefined || user.id > after)
				.sort((a, b) => (a.id < b.id ? -1 : 1))
				.slice(0, limit),
		search: async (query, options) => {
			const text = query.trim().toLowerCase();
			if (!text) return [];
			return users
				.filter((user) =>
					[user.name, user.username ?? "", user.email].some((field) =>
						field.toLowerCase().includes(text),
					),
				)
				.sort((a, b) => a.name.localeCompare(b.name))
				.slice(0, options?.limit ?? 10);
		},
	};
}

/**
 * The key of the app's test configuration as well: plugin roles belong to the whole database server,
 * so hosts that derived their passwords from different keys would lock each other out.
 */
const TEST_SETTINGS_KEY = new Uint8Array(32).fill(1);

function connectionOptions(
	config: TestDatabaseConfig,
	user: string,
	password: string,
	searchPath?: string,
): postgres.Options<Record<string, never>> {
	return {
		host: config.host,
		port: config.port,
		database: config.database,
		username: user,
		password,
		ssl: config.ssl,
		max: 2,
		onnotice: () => {},
		connection: {
			TimeZone: "UTC",
			...(searchPath !== undefined ? { search_path: searchPath } : {}),
		},
	};
}

/** A logger that records its lines, for the host's logs (exported for its tests). */
export function recordingLogger(entries: LogEntry[]): Logger {
	const write =
		(level: LogEntry["level"]) =>
		(details: LogFields | string, message?: string) => {
			if (typeof details === "string") {
				entries.push({ level, details: undefined, message: details });
			} else {
				entries.push({ level, details, message: message ?? "" });
			}
		};
	const logger: Logger = {
		fatal: write("error"),
		error: write("error"),
		warn: write("warn"),
		info: write("info"),
		debug: write("debug"),
		trace: write("debug"),
		child: () => logger,
	} as unknown as Logger;
	return logger;
}

/** The plugin's settings store in memory: values validated by the plugin's schemas. */
export function memorySettings(
	id: PluginId,
	manifest: PluginManifest,
	initial: Values,
): SettingsStore {
	const schemaOf = (scope: "global" | "user" | "meetingType") =>
		(manifest.settings as Record<string, unknown> | undefined)?.[scope] as
			(v.GenericSchema & { entries?: v.ObjectEntries }) | undefined;
	const fieldsOf = (scope: "global" | "user" | "meetingType"): Field[] => {
		const schema = schemaOf(scope);
		return schema ? settingsFields(schema) : [];
	};
	const scope = (
		name: "global" | "user" | "meetingType",
		start: Values,
	): SettingsScope => {
		let values: Values = start;
		return {
			async get() {
				const schema = schemaOf(name);
				if (!schema) return { ...values };
				const parsed = v.safeParse(schema as v.GenericSchema, values);
				if (!parsed.success) {
					const issues: SettingsIssue[] = parsed.issues.map((issue) => ({
						path: issue.path?.map((p) => String(p.key)).join(".") ?? "",
						message: issue.message,
					}));
					throw new SettingsSchemaError(issues);
				}
				return parsed.output as Values;
			},
			async set(patch, options) {
				values = applyPatch(fieldsOf(name), values, patch);
				void options;
			},
		};
	};
	const users = new Map<string, SettingsScope>();
	const types = new Map<string, SettingsScope>();
	const global = scope("global", initial);
	return {
		global,
		user(userId) {
			let found = users.get(userId);
			if (!found) {
				found = scope("user", {});
				users.set(userId, found);
			}
			return found;
		},
		type(typeId) {
			let found = types.get(typeId);
			if (!found) {
				found = scope("meetingType", {});
				types.set(typeId, found);
			}
			return found;
		},
	};
}

/** Creates the in-process host. The caller closes it with `close()`. */
export async function createTestHost(
	options: TestHostOptions,
): Promise<TestHost> {
	const clock = options.clock ?? new FakeClock();
	const settingsKey = options.settingsKey ?? TEST_SETTINGS_KEY;
	const timeZone = options.timeZone ?? "UTC";
	const baseUrl = options.baseUrl ?? "http://localhost";
	const byId = new Map(
		options.plugins.map((plugin) => [plugin.manifest.id, plugin]),
	);
	const logs: LogEntry[] = [];
	const logger = recordingLogger(logs);
	const events: RecordedEvent[] = [];
	const failures = new Map<PluginId, string>();
	const clients: Sql[] = [];
	const pluginClients = new Map<PluginId, { db: PluginDb }>();
	const admin = postgres(
		connectionOptions(
			options.database,
			options.database.user,
			options.database.password,
		),
	);
	clients.push(admin);

	// Resolution: the same code the app runs, with the enabled set.
	const installed = options.plugins.map((plugin) => ({
		manifest: plugin.manifest,
	}));
	const requested = new Set<PluginId>(
		options.enabled ?? options.plugins.map((plugin) => plugin.manifest.id),
	);
	const registry = new PluginRegistry(installed, {
		base: [],
		rebuildPermissions: () => {},
	});
	const resolution = registry.apply(requested);
	const running = new Set<PluginId>(resolution.order);

	// Provisioning: each plugin gets its schema, role, outbox and migrations, on a connection of its own.
	const provision = async (id: PluginId): Promise<ProvisionResult> => {
		const client = postgres(
			connectionOptions(
				options.database,
				options.database.user,
				options.database.password,
			),
		);
		try {
			return await provisionPluginSchema(drizzle({ client }), {
				id,
				password: pluginPassword(settingsKey, id),
				folder: byId.get(id)?.migrations,
				migratorUser: options.database.user,
				appUser: options.database.user,
			});
		} finally {
			await client.end();
		}
	};
	for (const id of resolution.order) {
		try {
			await provision(id);
		} catch (error) {
			const reason =
				error instanceof PluginDatabaseError ? error.message : String(error);
			failures.set(id, reason);
			running.delete(id);
		}
	}
	// The plugins that run, in dependency order. A plugin whose setup fails leaves it below.
	const runningOrder = () => resolution.order.filter((id) => running.has(id));
	const order = runningOrder();

	// Hooks: `after` events are recorded, and their handlers run on demand (`deliverEvents`).
	const afterHandlers = new Map<
		string,
		{
			event: string;
			deliver: (
				payload: unknown,
				attempt: number,
				eventId: string,
			) => Promise<void>;
		}
	>();
	let eventSeq = 0;
	/** The events whose after handlers have run: each event is delivered once. */
	const delivered = new Set<string>();
	const manifests = () => options.plugins.map((plugin) => plugin.manifest);
	const acting = createActing<ActorRef>({ kind: "system" });
	const hooks = createHookEngine<unknown>({
		acting,
		activeOrder: () => runningOrder(),
		pluginPointModes: pointModesFrom(manifests),
		dependenciesOf: dependenciesFrom(manifests),
		afterHandler: (name, event, deliver) => {
			afterHandlers.set(name, { event, deliver });
		},
		emit: async (_tx, event) => {
			eventSeq += 1;
			const id = `event-${eventSeq}`;
			events.push({ id, name: event.name, payload: event.payload });
			return id;
		},
		log: logger,
		retryLimit: 8,
	});

	// The plugin databases and settings are made once per plugin and shared by its context.
	const pluginDatabase = (id: PluginId): PluginDb => {
		const known = pluginClients.get(id);
		if (known) return known.db;
		const client = postgres(
			connectionOptions(
				options.database,
				pluginSchemaName(id),
				pluginPassword(settingsKey, id),
				pluginSchemaName(id),
			),
		);
		clients.push(client);
		const db = drizzle({ client }) as PluginDb;
		pluginClients.set(id, { db });
		return db;
	};
	const settingsStores = new Map<PluginId, SettingsStore>();
	const settingsFor = (id: PluginId): SettingsStore => {
		const store = memorySettings(
			id,
			byId.get(id)!.manifest,
			options.settings?.[id] ?? {},
		);
		settingsStores.set(id, store);
		return store;
	};

	// Server setup: registrations, then each running plugin's setup, in dependency order.
	const serverPlugins = new ServerPlugins({
		isActive: (id) => running.has(id),
		versionOf: (id) => byId.get(id)?.manifest.version,
		declaredRange: (consumer, id) => {
			const manifest = byId.get(consumer)?.manifest;
			const declared = [
				...Object.entries(manifest?.dependencies?.required ?? {}),
				...Object.entries(manifest?.dependencies?.optional ?? {}),
				...Object.entries(manifest?.dependencies?.recommended ?? {}),
			] as [string, string][];
			return declared.find(([dep]) => dep === id)?.[1];
		},
		undeclared: (consumer, id) =>
			logs.push({
				level: "warn",
				details: { consumer, plugin: id },
				message:
					"A plugin reads another plugin it does not declare as a dependency",
			}),
	});
	const enqueued: RecordedJob[] = [];
	const blockWrites: RecordedBlockWrite[] = [];
	const itemAppends: RecordedItemAppend[] = [];
	const liveChanges: RecordedLiveChange[] = [];
	const registrations: Registrations = createRegistrations({
		isActive: (id) => running.has(id),
		recordEvent: emitInPluginOutbox,
		subscribeEvent: () => {},
		signalLive: async (_tx, key) => {
			const [topic, params] = JSON.parse(key) as [
				string,
				[string, string | number | boolean][],
			];
			liveChanges.push({ topic, params: Object.fromEntries(params) });
		},
		asSystem: acting.asSystem,
		enqueue: async (name, payload, options) => {
			enqueued.push({ name, payload, key: options?.singletonKey });
			return null;
		},
		// The testkit runs no queue: a cancelled job is simply taken off the recorded list.
		cancelQueued: async (name, key) => {
			let cancelled = 0;
			for (let index = enqueued.length - 1; index >= 0; index -= 1) {
				const job = enqueued[index]!;
				if (job.name === name && job.key === key) {
					enqueued.splice(index, 1);
					cancelled += 1;
				}
			}
			return cancelled;
		},
	});
	// The datasets of the running plugins and the test's core datasets, through the runner the app uses.
	const coreDatasets = new Map(
		(options.coreDatasets ?? []).map((definition) => [
			`core/${definition.name}`,
			{ key: `core/${definition.name}`, plugin: "core" as const, definition },
		]),
	);
	const datasets = createDatasetRunner<DatasetSource>({
		bind: acting.bind,
		registrations: {
			datasets: (): RegisteredDataset<DatasetSource>[] => [
				...coreDatasets.values(),
				...registrations.datasets(),
			],
			dataset: (key) => coreDatasets.get(key) ?? registrations.dataset(key),
		},
		transact: (source, fn) =>
			acting.asSystem(() =>
				(source === "core"
					? (drizzle({ client: admin }) as PluginDb)
					: pluginDatabase(source)
				).transaction(fn),
			),
		reasons: {
			invalid: keyReference("ui_dataset_record_invalid"),
			duplicate: keyReference("ui_dataset_record_duplicate"),
		},
	});
	const purges: RecordedPurge[] = [];
	const ruleStarts: RecordedRuleStart[] = [];
	const confirmed = new Map<string, Temporal.Instant>();
	const protocolState: FakeProtocolState = {
		changed: new Map(),
		created: new Map(),
		byOrigin: new Map(),
		issued: new Map(),
		attachments: new Map(),
		count: 0,
	};
	const entries = order.flatMap((id) => {
		const plugin = byId.get(id)!;
		return plugin.server
			? [
					{
						id,
						version: plugin.manifest.version,
						manifest: plugin.manifest,
						entry: plugin.server,
					},
				]
			: [];
	});
	await setUpServers({
		entries,
		registrations,
		plugins: serverPlugins,
		context: (entry, registered, access) =>
			buildServerContext({
				acting: actingContext(acting, {
					system: { kind: "system" },
					anonymous: { kind: "anonymous" },
					// Without a list of accounts, every id is one.
					user: async (id) =>
						options.users === undefined ||
						options.users.some((user) => user.id === id)
							? { kind: "user", id }
							: undefined,
				}),
				id: entry.id,
				version: entry.version,
				db: () => pluginDatabase(entry.id),
				logger,
				config: { baseUrl, timeZone },
				settings: pluginSettings(entry.id, settingsFor(entry.id)) as never,
				hooks: hooks.hooksFor(entry.id),
				registrations: registered,
				plugins: access,
				localeOf: async () => "en",
				confirmedUntil: async () => {
					const until = confirmed.get(acting.current().id!);
					return until && Temporal.Instant.compare(clock.now(), until) < 0
						? until
						: undefined;
				},
				users: fakeUsers(options.users ?? [], options.userGroups ?? {}),
				permissionsAllows: fakePermissionsAllows(
					options.userGroups ?? {},
					options.permits,
					acting.current,
				),
				storage: fakeStorage(),
				rateLimit: fakeRateLimit(clock.now),
				cache: fakeCache(clock.now, (fn) =>
					acting.run({ kind: "anonymous" }, fn),
				),
				secrets: fakeSecrets(entry.id),
				rules: fakeRules(entry.manifest, options.rules ?? [], ruleStarts),
				http: fakeHttp(),
				...(options.binaries?.[entry.id]
					? { binaries: fakeBinaries(entry.id, options.binaries[entry.id]!) }
					: {}),
				datasets: createDatasetConsumer({
					plugin: entry.id,
					access: entry.manifest.datasetAccess,
					runner: () => datasets,
					actor: acting.current,
					purged: async ({ plugin, dataset, count }) => {
						purges.push({ plugin, dataset, count });
					},
				}),
				timeZone: async () => timeZone,
				languages: () => options.languages ?? ["en", "de"],
				...(options.types
					? { types: fakeTypeReader(options.types, acting.current) }
					: {}),
				...(options.text ? { text: options.text } : {}),
				...fakeSeo(options.siteName ?? "Tingbok", options.protocols ?? []),
				...(options.protocols
					? fakeProtocolServices(
							options,
							{ blockWrites, itemAppends, state: protocolState },
							acting.current,
							entry.manifest,
							clock.now,
						)
					: {}),
			}),
		log: logger,
	});
	for (const [id, reason] of serverPlugins.failures()) {
		failures.set(id, reason);
		running.delete(id);
	}

	/** A handler for the actor of its context, as the host calls it; without one, at system level. */
	const runsForCaller =
		<I, C, R>(handler: (input: I, ctx: C) => R) =>
		(input: I, ctx: C): R =>
			acting.run(
				(ctx as { actor?: ActorRef } | undefined)?.actor ?? { kind: "system" },
				() => handler(input, ctx),
			);
	const forCaller = (action: RegisteredAction): RegisteredAction => ({
		...action,
		def: { ...action.def, handler: runsForCaller(action.def.handler) },
	});

	return {
		resolution,
		order: runningOrder(),
		failures,
		hooks,
		events,
		enqueued,
		blockWrites,
		itemAppends,
		logs,
		clock,
		// A plugin reads its own exports, which is never an undeclared read.
		exportsOf: (id) => serverPlugins.access(id).get(id),
		settingsOf: (id) => settingsStores.get(id),
		action: (id, name) => {
			const found = registrations.action(id, name);
			return found && forCaller(found);
		},
		as: acting.run,
		identityAssign: (id) => registrations.identityAssignOf(id),
		availabilityPredicates: () =>
			registrations.availabilityPredicates().map((entry) => ({
				...entry,
				predicate: (actor) => acting.run(actor, () => entry.predicate(actor)),
			})),
		datasets,
		purges,
		ruleStarts,
		liveChanges,
		surfaces: (id) => {
			const { actions, routes, views, live } = registrations.surfaces(id);
			return {
				actions: actions.map(forCaller),
				routes: routes.map((entry) => ({
					...entry,
					route: {
						...entry.route,
						handler: runsForCaller(entry.route.handler),
					},
				})),
				views: views.map(({ lang, definition }) => ({
					lang,
					load: (request, reader) =>
						acting.run(reader, () => definition.load(request)),
				})),
				live: live.map(({ topic, definition }) => ({
					topic,
					public: definition.public === true,
					allow: async (params, reader) => {
						if (reader.kind === "anonymous" && definition.public !== true) {
							return false;
						}
						const parsed = v.safeParse(definition.params, params);
						return (
							parsed.success &&
							(await acting.run(reader, () => definition.allow(parsed.output)))
						);
					},
				})),
			};
		},
		access: (consumer) => serverPlugins.access(consumer),
		db: pluginDatabase,
		admin,
		reprovision: provision,
		confirmIdentity(userId) {
			confirmed.set(userId, clock.now().add({ minutes: 5 }));
		},
		async runJob(id, name, payload = {}) {
			const full = `${id}/${name}`;
			const definition = registrations
				.jobDefinitions()
				.find((job) => job.name === full);
			if (!definition) throw new Error(`No job ${full} is defined`);
			await definition.handler(payload as never, undefined as never);
		},
		async deliverEvents() {
			for (const event of [...events]) {
				if (delivered.has(event.id)) continue;
				for (const [, handler] of afterHandlers) {
					if (handler.event === event.name) {
						await handler.deliver(event.payload, 0, event.id);
					}
				}
				delivered.add(event.id);
			}
			// A plugin's own events (`ctx.events.define`) are written to its `_outbox`: deliver those as well.
			for (const id of [...running]) {
				// raw-sql: reads the plugin's own _outbox as the migrating login: the plugin's role may only insert there.
				const rows =
					await admin`SELECT id, name, payload FROM ${admin(pluginSchemaName(id))}.${admin(OUTBOX_TABLE)}`;
				for (const row of rows) {
					const key = `outbox:${row.id}`;
					if (delivered.has(key)) continue;
					for (const [, handler] of afterHandlers) {
						if (handler.event === row.name) {
							await handler.deliver(row.payload, 0, String(row.id));
						}
					}
					delivered.add(key);
				}
			}
		},
		async close() {
			await Promise.all(clients.map((client) => client.end({ timeout: 5 })));
		},
	};
}

/**
 * The connection of a scratch database from the app's `DB_*` variables (the names the repository's
 * test database uses): `DB_SSL` is `off`, `no-verify` or `verify`, as in the app.
 */
export function databaseFromEnv(
	env: Readonly<Record<string, string | undefined>>,
): TestDatabaseConfig {
	const need = (name: string): string => {
		const value = env[name];
		if (value === undefined || value === "") {
			throw new Error(`databaseFromEnv: ${name} is not set`);
		}
		return value;
	};
	const ssl = env.DB_SSL ?? "off";
	return {
		host: need("DB_HOST"),
		port: Number(need("DB_PORT")),
		database: need("DB_NAME"),
		user: need("DB_USER"),
		password: need("DB_PASSWORD"),
		ssl:
			ssl === "off"
				? false
				: ssl === "no-verify"
					? { rejectUnauthorized: false }
					: true,
	};
}
