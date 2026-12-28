/*
 * The contexts a plugin receives: `ServerContext` in `defineServer`, `ClientContext` in
 * `defineClient`. They are interfaces; the host implements them. Plugins never import host
 * internals.
 */
import type {
	GenericSchema,
	InferInput,
	InferOutput,
	ObjectSchema,
	ObjectEntries,
} from "valibot";
import type { PgAsyncDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { EmptyRelations } from "drizzle-orm";
import type { Component, Snippet } from "svelte";
import type { Auth } from "../auth/index.ts";
import type { EditorExtension } from "../editor/types.ts";
import type { I18nKey } from "../i18n/types.ts";
import type { Logger } from "../log/index.ts";
import type {
	AccessChecker,
	IdentityAssign,
	ProtocolStatus,
	SyntaxRoot,
} from "../syntax/types.ts";
import type { Temporal } from "../time/index.ts";
import type { Hooks, ProtocolBadge, SeoPageRef } from "./hooks.ts";
import type { PluginId } from "./id.ts";
import type {
	PluginAccess,
	PluginClientExports,
	ServerPluginAccess,
} from "./exports.ts";
import type { PermissionId } from "./permissions.ts";
import type { Datasets } from "./datasets.ts";
import type { Attachments } from "./attachments.ts";
import type { Rules } from "./rules.ts";
import type { ProtocolDraft } from "./protocol-writes.ts";
import type { BlockViewProps, Views } from "./views.ts";
import type { Live } from "./live.ts";

/** The Drizzle handle on the plugin's own pool, role and schema. */
export type PluginDb = PgAsyncDatabase<PgQueryResultHKT, EmptyRelations>;

/** The non-secret instance configuration. */
export interface InstanceConfig {
	readonly baseUrl: string;
	readonly timeZone: string;
	readonly [key: string]: unknown;
}

// ---- Settings ----------------------------------------------------------------------------

export type SettingsScope = "global" | "user" | "meetingType";

/** The Valibot object schemas of a manifest's `settings`, one per scope. */
export interface SettingsSchemas {
	global?: ObjectSchema<ObjectEntries, undefined>;
	user?: ObjectSchema<ObjectEntries, undefined>;
	meetingType?: ObjectSchema<ObjectEntries, undefined>;
}

/** One scope's values: read and write. A write is one transaction (value, audit, outbox event). */
export interface SettingsHandle<T = Record<string, unknown>> {
	get(): Promise<T>;
	set(patch: Partial<T>): Promise<void>;
}

/** `ctx.settings`: global, per user and per meeting type. */
export interface Settings<S extends SettingsSchemas = SettingsSchemas> {
	global: SettingsHandle<ScopeValues<S["global"]>>;
	user(userId: string): SettingsHandle<ScopeValues<S["user"]>>;
	type(typeId: string): SettingsHandle<ScopeValues<S["meetingType"]>>;
}

type ScopeValues<S> = S extends GenericSchema
	? InferOutput<S>
	: Record<string, unknown>;

// ---- Actions, routes, jobs, events ----------------------------------------------------------

export interface ActionDef<I extends GenericSchema, O extends GenericSchema> {
	input: I;
	output?: O;
	permission: PermissionId;
	/**
	 * The name of the input field that holds a protocol id. The host then checks `permission` against
	 * that protocol (a type-scoped permission, such as `core:protocol.edit`) before the handler runs; a
	 * protocol that does not exist is refused exactly as one the caller may not use.
	 */
	protocol?: string;
	/**
	 * The name of the input field that holds a meeting type id, checked the same way as `protocol`
	 * (for example `core:protocol.read-internal` on the type). Set one of `protocol` and `meetingType`.
	 */
	meetingType?: string;
	/** Writes an audit entry for each call. */
	audit?: boolean;
	handler(
		input: InferOutput<I>,
		ctx: ActionContext,
	): Promise<InferInput<O>> | InferInput<O>;
}

export interface ActionContext {
	/** The transaction on the plugin's connection. */
	db: PluginDb;
	actor: { kind: "user" | "token" | "system" | "anonymous"; id?: string };
	/**
	 * The address the call came from, when the host knows it (a page load or a call from a browser);
	 * absent for system calls. Use it for limits per caller, never for access decisions.
	 */
	clientAddress?: string;
}

/** A declared action's schemas: its input, and its output when it has one. */
export type ActionSchemas = { input: GenericSchema; output?: GenericSchema };

/**
 * A plugin's declared actions, by name (`defineServer({ manifest, actions })`). The host's typed client and
 * the setup's `ctx.actions.define` both take their names and schemas from here.
 */
export type ActionDeclarations = Record<string, ActionSchemas>;

type MaybePromise<T> = T | Promise<T>;

/** The definition of a declared action: its permission, its handler and the schemas' types. */
export type ActionDefinition<D extends ActionSchemas> = {
	input: D["input"];
	output?: D["output"];
	permission: PermissionId;
	/** The input field that holds a protocol id; the host checks `permission` against that protocol. */
	protocol?: string;
	/** The input field that holds a meeting type id; the host checks `permission` against that type. */
	meetingType?: string;
	/** Writes an audit entry for each call. */
	audit?: boolean;
	handler(
		input: InferOutput<D["input"]>,
		ctx: ActionContext,
	): MaybePromise<
		D extends { output: infer O extends GenericSchema }
			? InferInput<O>
			: unknown
	>;
};

/** `ctx.actions`: defines the actions the server entry declares; the host calls them through `callPluginAction`. */
export interface Actions<A extends ActionDeclarations = ActionDeclarations> {
	define<N extends keyof A & string>(
		name: N,
		action: ActionDefinition<A[N]>,
	): void;
}

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * What a route's handler gets: the action context, the path's parameters, the URL's query and the request's
 * headers (for conditional requests such as `If-None-Match`, or the signature of a webhook).
 */
export interface RouteContext extends ActionContext {
	/** The values of the path's `:parameters`, as the request's URL names them. */
	params: Readonly<Record<string, string>>;
	/** The parameters of the URL's query, unchecked. A GET route also gets them as its input. */
	query: URLSearchParams;
	/** The request's headers. */
	headers: Headers;
	/** The language the app speaks to whoever asks: their setting, or what their browser prefers. */
	locale: string;
}

/** The protocol or the meeting type that a permission is asked about. */
export type RouteResource = { protocolId: string } | { typeId: string };

type RouteAccess =
	| {
			permission: PermissionId;
			auth?: never;
			/**
			 * The protocol or the meeting type that `permission` is checked against, from the path's parameters. One
			 * that does not exist is refused like one the caller may not use.
			 */
			resource?: (params: Readonly<Record<string, string>>) => RouteResource;
	  }
	| { auth: "public" | "token"; permission?: never; resource?: never };

type RouteAnswer<O extends GenericSchema> = {
	/** The schema of the JSON answer. */
	output?: O;
};

/**
 * Returns the route's answer: a value (validated against `output` and sent as JSON), `undefined` (204), or a
 * `Response` the handler built itself (a text file, a `304`). A `Response` is sent as it is.
 */
type RouteHandler<Input, O extends GenericSchema> = (
	input: Input,
	ctx: RouteContext,
) =>
	| Promise<InferInput<O> | Response | undefined>
	| InferInput<O>
	| Response
	| undefined;

/** A route that takes JSON: the body of the request, or the query of a GET, checked with `input`. */
export type JsonRouteDef<
	I extends GenericSchema,
	O extends GenericSchema,
> = RouteAnswer<O> &
	RouteAccess & {
		body?: "json";
		maxBytes?: never;
		input?: I;
		handler: RouteHandler<InferOutput<I>, O>;
	};

/**
 * A route that takes its body as it was sent, for a webhook whose signature covers the exact bytes, or for a file.
 * Nothing about the body is checked but its size.
 */
export type RawRouteDef<O extends GenericSchema> = RouteAnswer<O> &
	RouteAccess & {
		body: "raw";
		/** The largest body in bytes; a larger one is refused (413) while it is read. */
		maxBytes: number;
		input?: never;
		handler: RouteHandler<Uint8Array<ArrayBuffer>, O>;
	};

/** A route that takes a form with its files, `multipart/form-data` or `application/x-www-form-urlencoded`. */
export type FormRouteDef<O extends GenericSchema> = RouteAnswer<O> &
	RouteAccess & {
		body: "form";
		/** The largest body in bytes, files included; a larger one is refused (413) while it is read. */
		maxBytes: number;
		input?: never;
		handler: RouteHandler<FormData, O>;
	};

export type RouteDef<I extends GenericSchema, O extends GenericSchema> =
	JsonRouteDef<I, O> | RawRouteDef<O> | FormRouteDef<O>;

/** Where a route answers. */
export type RouteTarget = { method: HttpMethod; path: string };

/** A route as `ctx.routes.add` takes it: its method and path, with the fields of its definition. */
export type RouteDeclaration<
	I extends GenericSchema = GenericSchema<undefined>,
	O extends GenericSchema = GenericSchema<unknown>,
> = RouteDef<I, O> & RouteTarget;

/** `ctx.routes`: HTTP routes under `/api/v1/plugins/<ns>/<name>/…`. */
export interface Routes {
	add<
		I extends GenericSchema = GenericSchema<undefined>,
		O extends GenericSchema = GenericSchema<unknown>,
	>(
		route: JsonRouteDef<I, O> & RouteTarget,
	): void;
	add<O extends GenericSchema = GenericSchema<unknown>>(
		route: RawRouteDef<O> & RouteTarget,
	): void;
	add<O extends GenericSchema = GenericSchema<unknown>>(
		route: FormRouteDef<O> & RouteTarget,
	): void;
}

/** `ctx.jobs`: keyed job handlers, enqueueing and cancelling. */
export interface Jobs {
	define<P>(name: string, handler: (payload: P) => Promise<void>): void;
	enqueue<P>(
		name: string,
		payload: P,
		options?: { key?: string; startAfter?: Temporal.Instant },
	): Promise<void>;
	/**
	 * Cancels this plugin's jobs named `name` that are still waiting under `key` (not running): the job
	 * whose time has not come, or one that is retrying. A running job is never stopped, so its handler must
	 * still check its state. Resolves to how many were cancelled; the key can be used again afterwards.
	 */
	cancel(
		name: string,
		options: { key: string },
	): Promise<{ cancelled: number }>;
}

/** `ctx.events`: events emitted through the outbox; webhooks subscribe to `<ns>:<name>/<event>`. */
export interface Events {
	define<S extends GenericSchema>(
		name: string,
		schema: S,
	): EventHandle<InferOutput<S>>;
}

export interface EventHandle<P> {
	/** Emits in the given transaction, so the event exists only if the change commits. */
	emit(tx: PluginDb, payload: P): Promise<void>;
}

export interface Audit {
	/**
	 * Records an entry in the plugin's own transaction, so it exists exactly when the change commits.
	 * `action` is a verb such as `person.merged` (no colon); the log shows it as `<plugin id>.<action>`.
	 * The log names whoever the code acts for, or the plugin at system level. A job that works off somebody's
	 * request names them with `actor`, which only the system may give. `data` is redacted like every audit
	 * entry's details.
	 */
	write(
		tx: PluginDb,
		entry: {
			action: string;
			subject?: string;
			data?: Record<string, unknown>;
			actor?: { kind: "user" | "token" | "system" | "anonymous"; id?: string };
		},
	): Promise<void>;
}

/** One of the plugin's own files, as `ctx.storage.list` lists it. */
export interface StoredFileInfo {
	key: string;
	/** The size in bytes. */
	size: number;
	/** The type given to `put`, or `application/octet-stream`. */
	contentType: string;
}

/** `ctx.storage`: files, key-prefixed to the plugin. File data never goes into the database. */
export interface Storage {
	put(
		key: string,
		data: Uint8Array,
		options?: { contentType?: string },
	): Promise<void>;
	/** The whole file; `undefined` when there is none. */
	get(key: string): Promise<Uint8Array | undefined>;
	/**
	 * The file as a stream, for one that is passed on without holding it in memory, such as the body of a
	 * `Response`. Read it to its end or cancel it. `undefined` when there is none.
	 */
	read(
		key: string,
	): Promise<
		(StoredFileInfo & { body: ReadableStream<Uint8Array> }) | undefined
	>;
	/**
	 * The plugin's files in the order of their keys, those that start with `prefix` when it is given: at most
	 * `limit` (1 to 1000, 100 by default). For the next page pass the last key as `after`.
	 */
	list(options?: {
		prefix?: string;
		after?: string;
		limit?: number;
	}): Promise<StoredFileInfo[]>;
	delete(key: string): Promise<void>;
}

/** An account as the user directory shows it to a plugin. */
/** One rate-limit rule: at most `limit` requests per `windowSeconds`, counted under `key`. */
export interface RateLimitRule {
	/** Names the counted resource; the host prefixes it with the plugin's id and refuses a key it cannot store. */
	key: string;
	/** Requests allowed per window; the request that exceeds it is refused. */
	limit: number;
	/** The window length in whole seconds (1 to 86400). */
	windowSeconds: number;
}

/** The answer of `ctx.rateLimit.consume`: whether this request is within the limit, and the counts. */
export interface RateLimitDecision {
	allowed: boolean;
	/** Requests counted in the window, this one included. */
	count: number;
	limit: number;
	remaining: number;
	/** Whole seconds until the window ends, at least 1 (for a retry hint). */
	retryAfterSeconds: number;
}

/**
 * `ctx.rateLimit`: fixed-window counters in PostgreSQL, shared by every instance. Each call counts the
 * request, including a refused one, so call it before the work it guards and outside the transaction of
 * that work.
 */
export interface RateLimit {
	consume(rule: RateLimitRule): Promise<RateLimitDecision>;
}

/** How `ctx.cache.cached` keeps a value. */
export interface CacheOptions {
	/** The plugin's topics that drop the value: `invalidate` with one of them clears it on every instance. */
	invalidatedBy: string | readonly string[];
	/** How long the value is used at most, as the safety net for a lost invalidation. Default: 30 seconds. */
	ttl?: Temporal.DurationLike;
}

/**
 * `ctx.cache`: a cache in each instance for values that are expensive to compute and that any instance may
 * change. Every write path that changes such a value calls `invalidate` with its topic; the time to live
 * covers what no event reports. Keys and topics are the plugin's own (the host prefixes them). Use a small,
 * fixed set of keys: never a key made from unchecked input, because an entry is kept until its topic is
 * invalidated. Every caller shares the values, so `loader` runs with the rights of a visitor, whoever asks
 * first; a loader that needs more uses `ctx.asSystem`, and its caller then checks who may see the value.
 */
export interface PluginCache {
	/** The value for `key`: cached, or loaded by `loader` (concurrent callers share one load; a failure is not kept). */
	cached<T>(
		key: string,
		loader: () => Promise<T>,
		options: CacheOptions,
	): Promise<T>;
	/**
	 * Drops the values of a topic on every instance once `tx` commits. In an `after` handler, which has no
	 * transaction, pass `ctx.db`: the message is then sent at once.
	 */
	invalidate(tx: PluginDb, topic: string): Promise<void>;
}

export interface UserRecord {
	id: string;
	/** The identity provider's preferred username, when it sent one. */
	username?: string;
	name: string;
	email: string;
	/** The user's saved language (a canonical BCP 47 tag). */
	locale: string;
}

/**
 * `ctx.users`: the host's user directory. A plugin never reads core tables, so it asks here whether an
 * account exists (before it stores a user id) and looks accounts up for a picker.
 */
export interface Users {
	get(userId: string): Promise<UserRecord | undefined>;
	/**
	 * The ids of the accounts in any of the given groups (SSO group names), read at call time. An empty list
	 * of groups matches nobody. A plugin uses it to expand an audience; it never reads the groups of a user.
	 */
	withGroups(groups: readonly string[]): Promise<string[]>;
	/** Accounts in id order, `limit` at most, after the account `after` (for a backfill that visits every account). */
	list(options: { after?: string; limit: number }): Promise<UserRecord[]>;
	/** Accounts whose name, username or email contains `query` (case-insensitive), best first. */
	search(query: string, options?: { limit?: number }): Promise<UserRecord[]>;
}

/** `ctx.permissions`: checks against the policy. */
export interface Permissions {
	/**
	 * Whether whoever the code acts for holds a permission, as the host checks it: the permission's rule, and
	 * when `groups` is given, membership of one of them (an admin passes). The system holds every permission.
	 * A plugin passes group names as data and never reads a user's groups itself. To ask about somebody else,
	 * ask inside `ctx.asUser` or `ctx.asAnonymous`.
	 */
	allows(input: {
		permission: PermissionId;
		/** Group names, given as data: the check passes when the actor is in one of them (an admin always passes). */
		groups?: readonly string[];
		/**
		 * The protocol or the meeting type it is about. Permissions that belong to meeting types, such as
		 * `core:protocol.create` and `core:protocol.edit`, need one: without it, or for one that does not exist, the answer
		 * is `false` for everybody but the system.
		 */
		resource?: RouteResource;
	}): Promise<boolean>;
}

// ---- Secrets and outgoing requests ----------------------------------------------------------

/**
 * `ctx.secrets`: encrypts a value the plugin keeps in its own tables, such as an account password (a
 * setting cannot hold a secret inside a list). The host seals with the instance key and binds each value to
 * the plugin and to `scope`, so a value sealed for one place does not open in another. A sealed value is
 * text. Never log or return the plaintext.
 */
export interface Secrets {
	seal(plaintext: string, scope: string): string;
	/** Throws when the value does not open: a wrong key, scope or text. */
	open(sealed: string, scope: string): string;
}

/** The options of `ctx.http.fetch`: the request's own init and a timeout (default ten seconds). */
export type OutboundInit = RequestInit & { timeoutMs?: number };

/**
 * `ctx.http`: the one way a plugin makes an outgoing request. Only `https:` URLs without credentials are
 * sent, to hosts whose addresses are public unless the instance allows them. Plain `http:` is sent only to hosts the instance names for it. The request
 * connects to the address that was checked, never redirects (a 3xx answer is returned as it is) and reads a
 * bounded body.
 */
export interface OutboundHttp {
	fetch(url: string | URL, init?: OutboundInit): Promise<Response>;
}

// ---- Meeting type reader -------------------------------------------------------------------

/** A meeting type as a plugin lists it. */
export interface TypeSummary {
	id: string;
	name: string;
	shortName: string;
	/**
	 * The type's recurrence, when it has one: an RRULE (the subset the meeting types use) and the wall-clock start of the first
	 * occurrence (`YYYY-MM-DD HH:mm` or `YYYY-MM-DDTHH:mm`), as the type stores them.
	 */
	recurrence?: { rrule: string; dtstart: string; exdates?: readonly string[] };
}

/** The meeting types a plugin may list: the core policy decides, per type and per caller. */
export interface TypeReader {
	/**
	 * The meeting types whoever the code acts for may read internally (`core:protocol.read-internal` on each
	 * type), or with `level: "public"` the ones whose public protocols they may read (`core:protocol.read`),
	 * by name. The system sees every type.
	 */
	readable(options?: {
		/** `internal` by default; `public` lists the types whose public version may be read. */
		level?: "public" | "internal";
	}): Promise<TypeSummary[]>;
	/**
	 * Who may read a type's protocols, for a plugin that addresses them (a calendar audience): `everyone` when the
	 * type's public list is empty, so every signed-in user may read it. `groups` holds the SSO groups of the public,
	 * internal, editorial and manage lists in both cases, so check `everyone` first: the groups are all the readers
	 * only when it is false. `undefined` for an unknown type. Only at system level (`ctx.asSystem`).
	 */
	readers(typeId: string): Promise<TypeReaders | undefined>;
}

/** The readers of a meeting type: whether everyone signed in reads it, and the SSO groups named on its access lists. */
export interface TypeReaders {
	everyone: boolean;
	groups: string[];
}

// ---- Protocol reader -----------------------------------------------------------------------

export interface ProtocolSummary {
	id: string;
	slug: string;
	typeId: string;
	title?: string;
	date: Temporal.PlainDate | Temporal.PlainDateTime;
	status: ProtocolStatus;
	hasInternal: boolean;
	publishedAt?: Temporal.Instant;
	/** When the protocol first became a draft; kept when it is reopened or unpublished. */
	draftedAt?: Temporal.Instant;
}

/** An agenda item of a protocol (a level-2 heading), as `readAgenda` lists it. */
export interface AgendaEntry {
	/** The item's place in the agenda, from 0: the n-th level-2 heading of the tree. */
	position: number;
	/** What names the item in a link and in `appendToItem`. */
	anchor: string;
	/** Always safe to show a public reader: the heading, or the public title of an internal item. */
	title: string;
	internal: boolean;
}

/** A block of a protocol as `editBlocks` passes it: its front matter (an object) and its Markdown body. */
export interface ProtocolBlockView {
	readonly data: Readonly<Record<string, unknown>>;
	readonly body: string;
}

/** What `editBlocks` writes for one block: the whole front matter and the body; a field left out keeps its value. */
export interface ProtocolBlockUpdate {
	readonly data?: Readonly<Record<string, unknown>>;
	readonly body?: string;
}

/**
 * The API for core protocol data. Everything answers for whoever the code acts for (see `ServerContext.asSystem`):
 * what they may not read is left out as if it did not exist, `version: "internal"` without the permission is
 * refused, and a write needs their permission and names them as its author. Writes are structured edits (the same
 * path as the editors). At system level nothing is left out: a plugin that shows such a text to somebody keeps
 * the `access` flag and filters. A write at system level needs the matching `protocolAccess` in the manifest. The
 * audit log names the plugin with every write.
 */
export interface ProtocolReader {
	get(protocolId: string): Promise<ProtocolSummary | undefined>;
	/** The protocol with this slug, the last part of its page's address. */
	getBySlug(slug: string): Promise<ProtocolSummary | undefined>;
	readText(
		protocolId: string,
		options: { version: "public" | "internal" },
	): Promise<string | undefined>;
	/**
	 * Changes one key of the protocol's leading front matter. `change` gets the key's current value and
	 * returns the new one (`undefined` removes it); it runs inside the write, so it must be pure and quick.
	 * A user needs `core:protocol.edit` and is the author of the update. A publishing or published protocol is
	 * refused, and so are tokens (an update cannot name a token as its author) and anonymous callers. Returns
	 * whether the text changed: an unchanged value writes nothing.
	 */
	editFrontMatter(input: {
		protocolId: string;
		key: string;
		change: (current: unknown) => unknown;
	}): Promise<{ changed: boolean }>;
	/**
	 * Changes the blocks of one type that this plugin registered: every such block in a public part of the
	 * protocol is passed to `change` with its front matter (an object) and its Markdown body, and `change`
	 * returns the new front matter and body (a field left out keeps its value), or `undefined` to leave the
	 * block as it is. Blocks in internal parts are never passed. It runs inside the write, so it must be pure
	 * and quick. The write is a structured edit through the editors' path: a user needs
	 * `core:protocol.edit` and is the author of the update. A publishing or
	 * published protocol is refused, and so are tokens and anonymous callers. Returns whether the text changed.
	 */
	editBlocks(input: {
		protocolId: string;
		lang: string;
		change: (block: ProtocolBlockView) => ProtocolBlockUpdate | undefined;
	}): Promise<{ changed: boolean }>;
	/**
	 * The agenda of the protocol's current text, in order; `undefined` for a protocol the caller may not read.
	 * Every reader gets all items, an internal one with its public title.
	 */
	readAgenda(protocolId: string): Promise<AgendaEntry[] | undefined>;
	/**
	 * Adds Markdown to the end of an agenda item, as a structured edit through the editors' path: a user
	 * needs `core:protocol.edit` and is the author of the update.
	 * Text that would change the agenda outline is refused, and so are a publishing or published protocol,
	 * tokens and anonymous callers.
	 */
	appendToItem(input: {
		protocolId: string;
		anchor: string;
		markdown: string;
	}): Promise<{ changed: boolean }>;
	/**
	 * The parsed protocol (the tree the indexer and the lint read, with every node's access flag), for
	 * projections: a plugin rebuilds its rows from it after `document.indexed`. Same versions and
	 * access rules as `readText`.
	 */
	readTree(
		protocolId: string,
		options: { version: "public" | "internal" },
	): Promise<SyntaxRoot | undefined>;
	getType(
		typeId: string,
	): Promise<(TypeSummary & { anonymousRead: boolean }) | undefined>;
	/** The ids of the readable protocols in id order, for backfills. */
	listIds(options: { after?: string; limit: number }): Promise<string[]>;
	/**
	 * The summaries (no text, no titles of internal parts) of the readable protocols that match. Ordered by date (the start, else the date in the slug, as `date` reports it), then id. The
	 * dates are inclusive. Planned protocols are included. `after` is the `next` cursor of an earlier page with
	 * the same `order`, and `limit` is 1 to 200. `order: "published"` lists the protocols that were published by
	 * their last publish, newest first. `publicOnly` keeps the protocols that have a public page: published, of a
	 * type that allows anonymous reading.
	 */
	find(options: {
		typeId?: string;
		status?: ProtocolStatus;
		dateFrom?: Temporal.PlainDate;
		dateTo?: Temporal.PlainDate;
		publicOnly?: boolean;
		/** `date` by default. */
		order?: "date" | "published";
		after?: string;
		limit: number;
	}): Promise<{ protocols: ProtocolSummary[]; next?: string }>;
	/**
	 * The PDF of a protocol, or of one of its blocks (`blockRef` is the block's `id`).
	 * The same rules as the download: `version` is `public` by default, `internal` needs
	 * `core:protocol.read-internal`, and a reader without `core:protocol.read` is refused. Returns `undefined` when the protocol or the
	 * block does not exist.
	 *
	 * `stored` says that the file is the one kept when the protocol was published, which is the same each time. Any other
	 * is printed anew for each call, so no two are equal byte by byte.
	 */
	exportPdf(input: {
		protocolId: string;
		/** The version to print; the public one by default. */
		version?: "public" | "internal";
		blockRef?: string;
		/**
		 * The language of the template's texts: by default the setting of the user, or English for anybody else. The
		 * stored PDF of a published protocol keeps the one it was made in.
		 */
		locale?: string;
	}): Promise<
		{ bytes: Uint8Array; filename: string; stored: boolean } | undefined
	>;
	/**
	 * The page that `exportPdf` prints, as an HTML document of its own: the meeting type's PDF template with the
	 * text of the version, images as `data:` URLs, no scripts and nothing to load. For converting it to another format.
	 * Header and footer are not in it. The same rules as `exportPdf`; a published protocol is rendered from its
	 * published text.
	 */
	exportHtml(input: {
		protocolId: string;
		/** The version to show; the public one by default. */
		version?: "public" | "internal";
		blockRef?: string;
		/** The language of the template's texts, as for `exportPdf`. */
		locale?: string;
	}): Promise<{ html: string; filename: string } | undefined>;
	/**
	 * A file this plugin added at publish (`export.publish.extra`), by its `kind`, of a published protocol.
	 * The kind must be the plugin's own (`<plugin id>/…`). Stored extras are public: the reader needs
	 * `core:protocol.read`. Returns `undefined` when the
	 * protocol is not published or holds no such file.
	 */
	readStoredExport(input: {
		protocolId: string;
		kind: string;
	}): Promise<{ bytes: Uint8Array; filename: string } | undefined>;
	/**
	 * Changes the text of a protocol as one write: `change` gets a draft of the current text, internal parts
	 * included, and what it leaves in the draft is written as small edits, so open editors and the authorship of the
	 * other lines stay as they are. `change` runs inside the write, so it must be pure, quick and synchronous; when it
	 * throws, nothing is written.
	 *
	 * A user needs `core:protocol.edit` and `core:protocol.read-internal`, is the author of the change, and cannot
	 * change the outline of a locked agenda without `core:protocol.agenda.override`. At system level the plugin
	 * declares `protocolAccess: ["edit"]`. A publishing or published protocol is refused, and so are tokens and
	 * anonymous callers. Returns whether the text changed.
	 */
	edit(input: {
		protocolId: string;
		change: (draft: ProtocolDraft) => void;
	}): Promise<{ changed: boolean }>;
	/**
	 * New IDs for items that a change of yours will write into the protocol, such as `["M-12", "M-13"]` for two of
	 * the `namespace` `M`: from the plugin that owns the namespace, as a compile gives them. Use it for a text from
	 * elsewhere, whose IDs name other items here, together with `renameIds` of a draft. An ID you do not use stays
	 * unused. `count` is at most 1000. An empty list when no plugin that runs gives blocks or task lines such IDs.
	 * The same rules as `edit`, without the right to read internal parts.
	 */
	issueIds(input: {
		protocolId: string;
		namespace: string;
		count: number;
	}): Promise<string[]>;
	/**
	 * Creates a planned protocol of a meeting type; a user needs `core:protocol.create` on it, and at system level
	 * the plugin declares `protocolAccess: ["create"]`. `date` is a date, or a date and a time. `frontMatter` holds
	 * further front-matter keys (not `date` and `end`).
	 *
	 * The text is the type's agenda with the items of `agenda` (titles) between its start and its end, or, with
	 * `markdown`, that text alone. `markdown` has no front matter of its own.
	 *
	 * `originKey` names what asked for the protocol and must be stable: a request with a key that already created a
	 * protocol returns that protocol with `created: false`, so a repeated hook or a second instance creates nothing
	 * twice. All plugins share the keys, so start one with something only your plugin uses. Without a key every call
	 * creates a protocol. The `protocol.create` hooks run as for any creation.
	 */
	create(
		input: {
			typeId: string;
			originKey?: string;
			date: Temporal.PlainDate | Temporal.PlainDateTime;
			frontMatter?: Readonly<Record<string, unknown>>;
		} & (
			| { agenda?: readonly string[]; markdown?: undefined }
			| { markdown: string; agenda?: undefined }
		),
	): Promise<{ protocolId: string; created: boolean }>;
	/**
	 * Moves a protocol along its lifecycle, as the buttons on its page do: `in-progress` starts a planned protocol and
	 * reopens a draft, `draft` compiles one in progress, and compiles a draft again. A user needs
	 * `core:protocol.edit`; at system level the plugin declares `protocolAccess: ["lifecycle"]`. Any other move is
	 * refused.
	 */
	changeStatus(input: {
		protocolId: string;
		to: "in-progress" | "draft";
	}): Promise<void>;
	/**
	 * Publishes a draft: the same steps as the button, with the checks that block publishing (a text with such a
	 * problem is refused), the hooks and the PDFs, which takes seconds. A failure leaves a draft. `locale` is the
	 * language of the PDFs: by default the saved one of the user, else the default of the instance. A user needs
	 * `core:protocol.publish`; at system level the plugin declares `protocolAccess: ["lifecycle"]`. Never call it in a
	 * hook that runs in a transaction: use a job.
	 */
	publish(input: { protocolId: string; locale?: string }): Promise<void>;
	/**
	 * Takes a published protocol back to a draft and removes its stored PDFs. A user needs
	 * `core:protocol.unpublish`; at system level the plugin declares `protocolAccess: ["lifecycle"]`.
	 */
	unpublish(protocolId: string): Promise<void>;
	/**
	 * Deletes a protocol that is still `planned`; a user needs `core:protocol.delete` on it, and at system level the plugin declares `protocolAccess: ["create"]`. Any other status is refused and nothing
	 * changes: `deleted` is then `false`. A deleted protocol goes with its items as a protocol deletion does.
	 */
	deletePlanned(protocolId: string): Promise<{ deleted: boolean }>;
}

/** One entry of a plugin's sitemap source: a path under `/p/x/<ns>/<name>/`. */
export interface SitemapEntry {
	path: string;
	lastmod?: Temporal.Instant;
}

/** A plugin's source of public URLs for `sitemap.xml`. */
export interface SitemapSource {
	/** Names the source in its sitemap files; letters, digits and `-`. */
	id: string;
	count(): Promise<number>;
	list(range: { offset: number; limit: number }): Promise<SitemapEntry[]>;
}

/** What the admin set for the whole site under "Search engines and sharing". */
export interface SiteInfo {
	/** The site's name, as public pages show it. */
	name: string;
}

export interface Seo {
	/** The site's public facts (cached; `seo.indexing-changed` with the scope `settings` reports a change). */
	site(): Promise<SiteInfo>;
	/**
	 * The resolved decision for a page: the protocol, type and instance levels and the plugins' hooks. A
	 * protocol that does not exist is not indexed.
	 */
	indexing(page: SeoPageRef): Promise<{
		index: boolean;
		source: "instance" | "type" | "protocol" | "plugin";
	}>;
	/** Adds public pages to the sitemap; core drops entries whose `indexing` says noindex. */
	registerSitemapSource(source: SitemapSource): void;
}

/** The plain text of a Markdown text: its headings (H2 to H4) and its body; syntax removed, text kept. */
export interface PlainText {
	headings: string;
	body: string;
}

/** `ctx.text`: the shared Markdown pipeline's plain-text conversion, the one the editors' text reads by. */
export interface TextService {
	toPlainText(markdown: string): PlainText;
}

/** `ctx.binaries`: the programs the plugin's package.json names (`tingbokPlugin.binaries`). */
export interface Binaries {
	/**
	 * The absolute path of a program, to start it with. Throws when the app was built without it, so ask in `setup`:
	 * the plugin then does not start, and its page in the administration says why.
	 */
	path(name: string): string;
}

// ---- The server context ---------------------------------------------------------------------

/** The actor a predicate of `ctx.availability` is asked about. */
export interface AvailabilityActor {
	kind: "user" | "token" | "system" | "anonymous";
	id?: string;
}

/**
 * `ctx.availability`: named yes-or-no answers for the signed-in user. The host evaluates every active
 * plugin's predicates on each request of the app shell and hands the results to the browser; the client
 * reads a plugin's own answers with `ctx.availability(name)` as the `when` of a navigation item. A
 * predicate that throws or does not answer `true` counts as unavailable. Names are plugin-local; the
 * answer key is `<plugin>/<name>`. Predicates run on every navigation, so keep them cheap.
 */
export interface Availability {
	define(
		name: string,
		predicate: (actor: AvailabilityActor) => boolean | Promise<boolean>,
	): void;
}

/**
 * `ctx.env`: the values of the plugin's own environment variables and secrets (its manifest's `env` and `secrets`),
 * as the host read them at startup: each is the output of its Valibot schema, so it is typed by the schema when the
 * plugin reads it. A variable the operator did not set is `undefined` unless its schema allows that not at all.
 * Secrets are given in full: never log them. An outbound allow-list is given as its parsed policy.
 */
export type PluginEnvValues = Readonly<Record<string, unknown>>;

/** The Valibot schemas of a plugin's environment variables, by name: its manifest's `env` or `secrets`. */
export type PluginEnvSchemas = Readonly<Record<string, GenericSchema>>;

/**
 * The type of `ctx.env` for a manifest's `env` and `secrets`: each name holds the output of its schema. A
 * manifest that declares none gives `PluginEnvValues`'s loose type.
 */
export type PluginEnvOf<
	Env extends PluginEnvSchemas,
	Secrets extends PluginEnvSchemas,
> = {
	readonly [K in keyof Env]: InferOutput<Env[K]>;
} & {
	readonly [K in keyof Secrets]: InferOutput<Secrets[K]>;
};

/**
 * What a time zone is asked for (`ctx.time.getTimezone`), by id. The `time.timezone` hook gets the same ids; give
 * all that are known, so that a handler can decide by any of them.
 */
export interface TimezoneContext {
	protocolId?: string;
	/** The id of the meeting type. */
	typeId?: string;
	userId?: string;
}

export interface ServerContext<
	S extends SettingsSchemas = SettingsSchemas,
	A extends ActionDeclarations = ActionDeclarations,
	Values extends PluginEnvValues = PluginEnvValues,
> {
	id: PluginId;
	/** This plugin's own SemVer version. */
	version: string;
	/**
	 * Whoever the code acts for now: the caller of the action, the route or the page load, also inside the
	 * exports of another plugin; the system in hooks, events, jobs and the setup.
	 */
	actor(): { kind: "user" | "token" | "system" | "anonymous"; id?: string };
	/**
	 * Runs `fn` at system level. Actions, routes and page loads run for their caller: the services of this
	 * context and the exports of other plugins then give them no more than that caller may do. Hooks, events,
	 * jobs and the setup already run at system level. Use it on purpose, for the one step that needs it, and
	 * check first what the caller may ask for.
	 */
	asSystem<T>(fn: () => Promise<T>): Promise<T>;
	/** Runs `fn` with the rights of a visitor who is not signed in, such as for a text that everybody gets. */
	asAnonymous<T>(fn: () => Promise<T>): Promise<T>;
	/**
	 * Runs `fn` for a user, with their current groups; an account without access has the rights of a visitor.
	 * Only at system level: a job or a webhook that acts for somebody. A caller cannot act as somebody else.
	 */
	asUser<T>(userId: string, fn: () => Promise<T>): Promise<T>;
	db: PluginDb;
	logger: Logger;
	config: Readonly<InstanceConfig>;
	/** The plugin's own environment variables (see `PluginEnvOf`); typed when `defineServer` gets the manifest. */
	env: Values;
	settings: Settings<S>;
	hooks: Hooks;
	actions: Actions<A>;
	routes: Routes;
	jobs: Jobs;
	events: Events;
	audit: Audit;
	storage: Storage;
	/** Database-backed rate limits, counted across every instance (see `RateLimit`). */
	rateLimit: RateLimit;
	/** Values computed once per instance and dropped on every instance (see `PluginCache`). */
	cache: PluginCache;
	/** Encrypts values the plugin stores in its own tables (see `Secrets`). */
	secrets: Secrets;
	/** The one outgoing HTTP client (see `OutboundHttp`). */
	http: OutboundHttp;
	/** The programs that came with the plugin (see `Binaries`). */
	binaries: Binaries;
	/** Version-aware access to other plugins' exports. */
	plugins: ServerPluginAccess;
	/**
	 * The server part of this plugin's identity contribution (its manifest `syntax.identity`): the ID
	 * pass calls the handler for nodes without an ID, and the manifest's `assign` is the fallback.
	 * Registered during `setup`; one handler per plugin.
	 */
	identity: { assign(handler: IdentityAssign): void };
	permissions: Permissions;
	/**
	 * Named yes-or-no answers for the signed-in user, read by the app's navigation through the client's
	 * `ctx.availability(name)` (see `Availability`).
	 */
	availability: Availability;
	/**
	 * Registers the plugin's data sets for retention, export, import and the person export (see
	 * `DatasetDefinition`, ADR 0072), and calls every dataset of the instance when the manifest declares
	 * `datasetAccess` (ADR 0074).
	 */
	datasets: Datasets;
	auth: Auth;
	users: Users;
	/** Whether whoever the code acts for may read a protocol, read its internal parts, or edit it. */
	access: AccessChecker;
	/** The meeting types a plugin may list (`ctx.types.readable`). */
	types: TypeReader;
	protocols: ProtocolReader;
	/** The files of protocols. */
	attachments: Attachments;
	/** Starts the rules of a meeting type that wait for one of the plugin's `ruleTriggers`. */
	rules: Rules;
	/** The zone of a protocol, a meeting type or a user, else the instance's (`ctx.time.getTimezone`). */
	time: { getTimezone(context?: TimezoneContext): Promise<string> };
	/**
	 * The languages of this instance as canonical BCP 47 tags: those the app and the enabled plugins have texts in.
	 * They change when a plugin is enabled or disabled, so ask when you need them.
	 */
	languages(): readonly string[];
	seo: Seo;
	/** Plain text of Markdown (`ctx.text.toPlainText`), the text search indexes. */
	text: TextService;
	/** The data of this plugin's blocks on the read-only and the public page of a protocol (see `ViewDefinition`). */
	views: Views;
	/** Telling the pages that are open that something changed; `useLive` in the browser listens. */
	live: Live;
}

// ---- The client context ---------------------------------------------------------------------

/** A reactive predicate on the context, for `slot(..., { when })`. */
export type SlotCondition = () => boolean;

export interface SlotOptions {
	order?: number;
	when?: SlotCondition;
}

/** An entry of the user menu. It renders as a menu item or, in the menu of small screens, as a link. */
export type UserMenuItem = Component<{ href: string; children: Snippet }>;

export interface UserMenuSlotProps {
	/**
	 * The component to render each entry with, so it takes part in the menu's keyboard handling. The slot is
	 * rendered twice on a page (for wide and for small screens), so its content must not contain fixed ids.
	 */
	Item: UserMenuItem;
}

/** What the slots of a protocol's page get. */
export interface ProtocolSlotProps {
	protocolId: string;
	typeId: string;
	/** `planned`, `in-progress`, `draft`, `publishing` or `published`. */
	status: string;
	/** Whether the reader may change the text now: they hold `core:protocol.edit` and it is not published. */
	canEdit: boolean;
	/** Whether the reader may read the internal parts (`core:protocol.read-internal`). */
	canReadInternal: boolean;
}

export interface ProtocolDownloadsSlotProps {
	protocolId: string;
	typeId: string;
	/** The last part of the page's address (see `ProtocolReader.getBySlug`). */
	slug: string;
	/** `planned`, `in-progress`, `draft`, `publishing` or `published`. */
	status: string;
	/**
	 * Whether to offer the internal version: the reader may read it (`core:protocol.read-internal`). Always false on
	 * the public page, which is the same for everybody.
	 */
	canReadInternal: boolean;
}

export interface ProtocolSidebarSlotProps extends ProtocolSlotProps {
	/** Whether the editors are open beside the sidebar; otherwise it stands beside the read-only view. */
	editing: boolean;
}

export interface ProtocolToolbarSlotProps {
	protocolId: string;
	hasInternal: boolean;
	canEdit: boolean;
}

export interface ProtocolViewFooterSlotProps {
	protocolId: string;
	typeId: string;
	status: string;
	/** Whether the reader holds `core:protocol.edit`, whatever the status (the server checks again). */
	canEdit: boolean;
}

/** A button of an editor's toolbar. */
export interface EditorToolProps {
	/** The button's text, from a message. */
	label: string;
	onclick: () => void;
	/** For a button that switches something on and off: whether it is on. */
	pressed?: boolean;
	disabled?: boolean;
}

export interface EditorToolbarSlotProps {
	protocolId: string;
	editor: "visual" | "source";
	/** Whether the text can be changed now. A tool that changes it is `disabled` while this is false. */
	canEdit: boolean;
	/** The component to render each button with, so it takes part in the toolbar's keyboard handling. */
	Tool: Component<EditorToolProps>;
	/** Inserts Markdown as a block of its own after the block the cursor is in; nothing without `canEdit`. */
	insert: (markdown: string) => void;
}

export interface BlockActionsSlotProps {
	protocolId: string;
	lang: string;
	/** The fence text of the whole block. */
	source: string;
	attributes: Readonly<Record<string, unknown>>;
	body: string;
}

export interface AgendaItemSlotProps {
	protocolId: string;
	/** What names the item (see `AgendaEntry`), as `ctx.protocols.appendToItem` takes it. */
	anchor: string;
	title: string;
	canEdit: boolean;
}

/** A slot that hands nothing to its components. */
export type NoSlotProps = Record<never, never>;

/** The slots of the host and what each hands to its components. */
export interface SlotProps {
	/** The search field of the navigation; shown to signed-in users. */
	"nav.main": NoSlotProps;
	/** Entries of the signed-in user's menu, before "Sign out". */
	"nav.user": UserMenuSlotProps;
	/** A section of the start page. */
	"dashboard.widget": NoSlotProps;
	/** Below the title of a protocol's page. */
	"protocol.header": ProtocolSlotProps;
	/** Further downloads, after those of the app, on a protocol's page and on its public page. */
	"protocol.downloads": ProtocolDownloadsSlotProps;
	/** Beside the text of a protocol's page, below it on small screens. */
	"protocol.sidebar": ProtocolSidebarSlotProps;
	/** The actions above the text of a protocol's page. */
	"protocol.toolbar": ProtocolToolbarSlotProps;
	/** The end of a protocol's page, with the editors and with the read-only view. */
	"protocol.footer": ProtocolSlotProps;
	/** Below the read-only view of a protocol's page (published, or a reader who does not open the editors). */
	"protocol.view.footer": ProtocolViewFooterSlotProps;
	/** The editors' toolbars, beside the Insert menu (the visual editor) or at the start (the source editor). */
	"editor.toolbar.insert": EditorToolbarSlotProps;
	/** The end of the editors' toolbars. */
	"editor.toolbar.extra": EditorToolbarSlotProps;
	/** Below a block of this type in the editors' preview. */
	[blockActions: `block.actions:${string}`]: BlockActionsSlotProps;
	/** Below the heading of each agenda item, in the read-only view and in the editors' preview. */
	"agenda.item.actions": AgendaItemSlotProps;
	/** A section of the meeting type form. */
	"type.form.section": TypeFormSectionProps;
	/** The plugin section of the administration (see `ui.settingsPanel`). */
	"settings.admin": NoSlotProps;
	/** The user's own settings (see `ui.settingsPanel`). */
	"settings.user": NoSlotProps;
	/** The control of a setting (see `ui.settingWidget`). */
	[settingWidget: `settings.widget:${string}`]: SettingWidgetProps;
	/** The end of the documentation's sidebar. */
	"docs.sidebar": NoSlotProps;
	/** The header of the public pages. */
	"public.header": NoSlotProps;
}

/**
 * The slots of plugins and what each hands to its components, keyed `<ns>:<name>/<slot>`. A plugin declares its
 * slots in `manifest.slots`, renders them with `Slot`, and augments this interface to type them for others:
 *
 * ```ts
 * declare module "@tingbok/plugin-sdk" {
 *   interface PluginSlots {
 *     "acme:budget/entry.actions": { entryId: string };
 *   }
 * }
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- augmented by plugins
export interface PluginSlots {}

/** The slots of the app alone. */
export type HostSlotName = keyof SlotProps;

/** The slots of the app and of the plugins. */
export type AllSlotProps = SlotProps & PluginSlots;

export type SlotName = keyof AllSlotProps;

/** A component that takes some or none of the props a slot hands it. */
export type SlotComponent<Name extends SlotName> =
	Component<AllSlotProps[Name]> | Component<Record<string, never>>;

/** What the settings form hands to the component of a custom widget. */
export interface SettingWidgetProps {
	/** The stored text value, empty when none is set. */
	value: string;
	/** The field's label and hint, already translated. */
	label: string;
	hint?: string;
	error?: string;
	/** Reports the new value (an empty text clears an optional field). */
	onchange: (value: string) => void;
}

/** What the visual editor's form hands to the control of a field (see `ui.editor.fieldWidget`). */
export interface FieldWidgetProps {
	/** The id of your input: the form shows the field's label, which names the element with this id. */
	id: string;
	/**
	 * The field's value as the front matter's YAML gives it, `undefined` when the field is missing. It follows the
	 * text, also while others edit it, and may be of any type: a user can write anything into the text.
	 */
	value: unknown;
	required: boolean;
	/** Writes a new value into the text; `undefined` removes the field. */
	onchange: (value: unknown) => void;
	/** The protocol being edited. */
	protocolId: string;
	/** The locale of the page. */
	locale: string;
	/** The time zone of the protocol. */
	timeZone: string;
	/** When the protocol first became a draft, once it has. */
	draftedAt?: Temporal.Instant;
}

/**
 * What the meeting type form hands to the components of its `type.form.section` slot. A section that keeps
 * its own settings registers a save with `registerSave`: the form saves the type first and, when that
 * succeeded, calls every registered save in turn, so one Save button saves the whole form. A save reports
 * whether its part was saved (a save that is not registered yet, or that has not loaded, is not called).
 */
export interface TypeFormSectionProps {
	/** The meeting type being edited. */
	typeId: string;
	/** Registers the section's save; returns the function that removes it. Call it from an effect. */
	registerSave: (save: () => Promise<boolean>) => () => void;
}

/** The head of a protocol's page: its title, status and badges. The page's buttons and links are not part of it. */
export interface ProtocolHeaderProps {
	protocolId: string;
	typeId: string;
	/** The title of the page, in the reader's language. An override renders it as the page's one `h1`. */
	title: string;
	/** `planned`, `in-progress`, `draft`, `publishing` or `published`. */
	status: string;
	/** The name of the status in the reader's language. */
	statusLabel: string;
	/** Whether the text has internal parts; false for a reader who may not read them. */
	hasInternal: boolean;
	/** The badges of the plugins (`protocol.badges`), each with the link its reader may follow. */
	badges: readonly {
		label: string;
		tone: ProtocolBadge["tone"];
		link?: { href: string; text: string };
	}[];
}

/**
 * A row of the protocol list. An override renders one table row (`TableRow`) with four cells: the date, the
 * protocol, its type and its status.
 */
export interface ProtocolRowProps {
	protocolId: string;
	/** The address of the protocol's page. */
	href: string;
	/** The name in the address, which the list shows for the protocol. */
	slug: string;
	/** `2026-12-24`, or `2026-12-24 19:00` when the start is known. */
	date: string;
	typeName: string;
	/** `planned`, `in-progress`, `draft`, `publishing` or `published`. */
	status: string;
	/** The name of the status in the reader's language. */
	statusLabel: string;
	hasInternal: boolean;
}

/** The host components that `override` may replace, and the props of each. */
export interface ReplaceableProps {
	ProtocolHeader: ProtocolHeaderProps;
	ProtocolRow: ProtocolRowProps;
}

/**
 * The components of plugins that `override` may replace, and the props of each, keyed `<ns>:<name>/<Component>`. A
 * plugin declares them in `manifest.components`, renders them with `Replaceable`, and augments this interface:
 *
 * ```ts
 * declare module "@tingbok/plugin-sdk" {
 *   interface PluginComponents {
 *     "acme:budget/EntryRow": { entryId: string; amount: string };
 *   }
 * }
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- augmented by plugins
export interface PluginComponents {}

/** The replaceable components of the app alone. */
export type HostComponentName = keyof ReplaceableProps;

/** The replaceable components of the app and of the plugins. */
export type AllReplaceableProps = ReplaceableProps & PluginComponents;

export type ReplaceableComponent = keyof AllReplaceableProps;

/** What an override gets: the props of the component it replaces, and that component as `Original`. */
export type OverrideProps<Key extends ReplaceableComponent> =
	AllReplaceableProps[Key] & { Original: Component<AllReplaceableProps[Key]> };

export interface RouteOptions {
	/** Mounts the page under `/p/x/<ns>/<name>/…` for anonymous readers. */
	public?: boolean;
	/** The page title in the head. */
	title?: I18nKey;
}

export interface RenderOptions {
	/** The component for the pages where a protocol is read (see `BlockViewProps`). */
	view?: Component<BlockViewProps<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any -- each view knows its data
}

/** `ctx.ui`: UI extension points. */
export interface UiExtensions {
	/**
	 * Adds a component to a slot: `SlotProps` lists the ones of the app and what each hands over, and
	 * `PluginSlots` the ones of the installed plugins. A slot of a plugin that is disabled, or whose version is
	 * outside the range you declare, renders nothing.
	 */
	slot<Name extends SlotName>(
		name: Name,
		component: SlotComponent<Name>,
		options?: SlotOptions,
	): void;
	/**
	 * Replaces a component of the app (`ReplaceableProps`) or of another plugin (`PluginComponents`). Render `Original` with the props you were given to add to it, instead of
	 * replacing it: overrides of several plugins then work together.
	 */
	override<Key extends ReplaceableComponent>(
		key: Key,
		component: Component<OverrideProps<Key>> | Component<Record<string, never>>,
	): void;
	/** Adds a page at `path` below `/x/<ns>/<name>`. */
	route(path: string, page: Component<any>, options?: RouteOptions): void; // eslint-disable-line @typescript-eslint/no-explicit-any -- any props
	navItem(item: {
		label: I18nKey;
		/** The path in the app, such as `/x/<ns>/<name>` for the page that `route("/", …)` adds. */
		href: string;
		/** A name of the SDK's icon set, or the path data of your own drawing in a 16 × 16 view box. */
		icon?: string;
		order?: number;
		when?: SlotCondition;
	}): void;
	settingsPanel(scope: "admin" | "user", component: Component<any>): void; // eslint-disable-line @typescript-eslint/no-explicit-any -- any props
	dashboardWidget(component: Component<any>, options?: SlotOptions): void; // eslint-disable-line @typescript-eslint/no-explicit-any -- any props
	/**
	 * The control the forms of settings show for a text field with `widget: name` (see `SettingWidgetProps`). Call it
	 * `<pluginId>/<name>`; a field with such a name is a plain text while the plugin is off.
	 */
	settingWidget(name: string, component: Component<SettingWidgetProps>): void;
	editor: {
		/**
		 * Adds to the visual editor, the source editor or both. Each part is a module of its own, which the app
		 * loads when an editor opens.
		 */
		extension(extension: EditorExtension): void;
		/**
		 * The control of one field in the form the visual editor shows for blocks of type `lang`, in place of the
		 * one the field's schema gives. The last plugin that names the field wins.
		 */
		fieldWidget(
			lang: string,
			field: string,
			component: Component<FieldWidgetProps>,
		): void;
	};
	/**
	 * Shows the blocks of a type: `component` in the preview beside the editors, where it may load data and change
	 * the text, and `view` on the read-only and the public page of a protocol. A view is rendered on the server
	 * and has to work without JavaScript; it gets the data that `ctx.views.define` loads. Without a view those pages
	 * show the block's fields and text in a plain form. The last plugin that names a type wins.
	 */
	render(
		lang: string,
		component: Component<any>, // eslint-disable-line @typescript-eslint/no-explicit-any -- any props
		options?: RenderOptions,
	): void;
}

export interface ClientContext {
	id: PluginId;
	version: string;
	ui: UiExtensions;
	plugins: PluginAccess<PluginClientExports>;
	/**
	 * The current answer of one of this plugin's server predicates (`ctx.availability.define`), as a
	 * reactive condition for `when`. False until the host has sent the answer, and for unknown names.
	 */
	availability(name: string): SlotCondition;
}
