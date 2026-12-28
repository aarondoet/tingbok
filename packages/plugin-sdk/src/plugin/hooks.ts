/*
 * Hooks: the behaviour-extension mechanism. A hook point has a payload type and the modes it
 * supports: `before` (may patch the payload or veto), `after` (delivered through the outbox, at
 * least once), `wrap` (around-advice), `resolve` (the first handler returning a value wins) and
 * `collect` (every handler's result that is not `undefined` is kept, in order).
 */
import type { GenericSchema, InferOutput } from "valibot";
import type { I18nKey } from "../i18n/types.ts";
import type { Temporal } from "../time/index.ts";
import type { PluginId } from "./id.ts";
import type { PermissionId } from "./permissions.ts";
import type {
	DirectoryEntry,
	LintOccurrences,
	ProtocolStatus,
} from "../syntax/types.ts";

export type HookMode = "before" | "after" | "wrap" | "resolve" | "collect";

/** The priority tiers of mention providers, best first. */
export type MentionTier = "field" | "protocol" | "registry" | "directory";

/** A provider's answer for a mention: the person or people group it names, and the tier it claims in. */
export interface MentionClaim {
	tier: MentionTier;
	kind: string;
	id: string;
	label: string;
	pluginId: string;
}

/** The context a mention is resolved or suggested in. */
export interface MentionContext {
	/** The field the mention sits in, when a plugin owns that field (for example `assignees`). */
	field?: string;
	protocolId: string;
	typeId: string;
}

/** A hook point's payload, the modes it supports and, for `resolve`, the type it resolves to. */
export interface HookSpec<
	Payload = unknown,
	Modes extends HookMode = HookMode,
	Result = never,
> {
	payload: Payload;
	modes: Modes;
	result: Result;
}

/** Thrown from a `before` handler to veto the action; the reason is shown to the user. */
export class HookAbort extends Error {
	readonly reason: I18nKey;

	constructor(reason: I18nKey) {
		super(`Hook aborted: ${reason.key}`);
		this.name = "HookAbort";
		this.reason = reason;
	}
}

/** A page the search-engine hooks are asked about. */
export type SeoPageRef =
	| { kind: "protocol"; protocolId: string; typeId: string }
	| { kind: "plugin-page"; pluginId: string; path: string };

/**
 * A page of the app itself that visitors reach without signing in (`seo.head`). Its indexing is not asked for:
 * such a page is never indexed.
 */
export type SeoAppPageRef = { kind: "app-page"; page: "start" | "sign-in" };

/** A link to another form of what the site publishes, such as a feed (`<link rel="alternate">`). */
export interface SeoLink {
	rel: "alternate";
	/** The media type of the target, such as `application/atom+xml`. */
	type: string;
	/** An absolute http(s) URL. */
	href: string;
	/** Names the link for the reader, in the page's language; at most 200 characters. */
	title?: string;
}

/** The head data of a public page (`seo.head`). */
export interface SeoHead {
	/** Without the " · <site name>" suffix. */
	title: string;
	/** At most 300 characters. */
	description?: string;
	/** An absolute http(s) URL. */
	canonical: string;
	/** Extra directives such as `noarchive` or `max-snippet:120`; a noindex decision forces `noindex, nofollow`. */
	robots: { follow: boolean; extra: string[] };
	/** `og:*` and `article:*` properties. */
	openGraph: Record<string, string | string[]>;
	/** Further tags; `robots` and `googlebot` names are not allowed. */
	meta: { name?: string; property?: string; content: string }[];
	/** Links to other forms of the site's content, at most 20, each address once. */
	links?: SeoLink[];
	/** Nodes of the one JSON-LD `@graph`. */
	jsonLd: Record<string, unknown>[];
}

/** The generated `robots.txt` (`seo.robots-txt`). */
export interface RobotsTxtData {
	groups: { userAgents: string[]; allow: string[]; disallow: string[] }[];
	sitemaps: string[];
}

type ProtocolRefPayload = { protocolId: string; typeId: string };

/**
 * A badge a plugin shows under a protocol's title, on the protocol page and on the public page (rendered on the
 * server, so it needs no JavaScript). It is metadata for everyone who may read the protocol: never internal text.
 */
export interface ProtocolBadge {
	/** The whole meaning, in the reader's language (the plugin's messages resolve in the request's locale). */
	label: string;
	/** Supports the text with a colour; it never carries meaning alone. */
	tone: "neutral" | "success" | "warning";
	/**
	 * A protocol the badge refers to. Core adds a link with that protocol's public label only when the reader may
	 * read it there (the public page links only a published protocol that anonymous readers may read).
	 */
	protocolId?: string;
}

/** A part a plugin adds to the PDF exports of a protocol. The template decides where it stands. */
export interface PdfSection {
	/** Names the section to templates, such as `acme:rooms/plan`: the plugin's ID and a name. */
	id: string;
	/** Printed escaped, as a heading. */
	title?: string;
	/**
	 * The content. The page runs no script and loads nothing from the network, so an image must be a `data:`
	 * URL. Escape what comes from users.
	 */
	html: string;
}

/** The hook points core exposes, with typed payloads. */
export interface CoreHookPoints {
	"protocol.create": HookSpec<
		{
			typeId: string;
			title?: string;
			/** An `after` handler gets the ISO text (`2026-12-24`, `2026-12-24T19:00:00`): the outbox stores JSON. */
			date: Temporal.PlainDate | Temporal.PlainDateTime | string;
			/** Set on the `after` event: the new protocol. */
			protocolId?: string;
		},
		"before" | "after"
	>;
	"protocol.update-meta": HookSpec<
		ProtocolRefPayload & {
			title?: string;
			/** The ISO text, as the schedule changed in the indexer. */
			date?: Temporal.PlainDate | Temporal.PlainDateTime | string;
		},
		"after"
	>;
	/** Plugins may apply system edits before the room is locked. */
	"protocol.before-publish": HookSpec<ProtocolRefPayload, "before">;
	"protocol.publish": HookSpec<ProtocolRefPayload, "before" | "after">;
	"protocol.unpublish": HookSpec<ProtocolRefPayload, "before" | "after">;
	"protocol.status-change": HookSpec<
		{ protocolId: string; from: ProtocolStatus; to: ProtocolStatus },
		"after"
	>;
	"protocol.delete": HookSpec<ProtocolRefPayload, "before" | "after">;
	/**
	 * Before a compile of an `in-progress` or `draft` protocol (also the one publishing runs), outside its
	 * transaction: plugins may apply system edits, which the compile then reads. Runs again on every compile,
	 * so a handler must be idempotent.
	 */
	"protocol.before-compile": HookSpec<ProtocolRefPayload, "before">;
	/**
	 * After a compile of a protocol (the outbox, at least once): the IDs are written and the items reconciled. A
	 * handler reconciles its own projections; the compile runs again on every compile, so a handler must be idempotent.
	 */
	"protocol.compiled": HookSpec<ProtocolRefPayload, "after">;
	"document.before-store": HookSpec<
		ProtocolRefPayload & { text: string },
		"before"
	>;
	/** A user's group set changed (at a sign-in or a refresh); `added` and `removed` name the groups. */
	"group.changed": HookSpec<
		{ userId: string; groups: string[]; added: string[]; removed: string[] },
		"after"
	>;
	/** `upToId` is the last document update the projection covers. */
	"document.indexed": HookSpec<
		ProtocolRefPayload & { upToId: number },
		"after"
	>;
	/**
	 * After a user saved the text of a draft (the save is indexed): fired once per indexing that follows user
	 * edits, in the outbox, so a handler may run more than once and must be idempotent. Saves made by the
	 * system (a plugin's own edits) do not fire it, so a handler's edit cannot trigger itself.
	 */
	"document.draft-saved": HookSpec<ProtocolRefPayload, "after">;
	/** Runs before a rule locks the protocol's agenda (`agenda_locked_at`); a handler may veto the lock. */
	"agenda.lock": HookSpec<ProtocolRefPayload, "before">;
	"type.save": HookSpec<{ typeId: string }, "before" | "after">;
	/**
	 * A meeting type's access lists changed, so other people may read or edit its protocols. Emitted in the
	 * transaction that stores the lists, and only when they differ from before. `ctx.types.readers` answers with
	 * the new readers.
	 */
	"type.access-changed": HookSpec<{ typeId: string }, "after">;
	"rule.fire": HookSpec<
		ProtocolRefPayload & { ruleId: string },
		"before" | "after"
	>;
	/**
	 * A rule runs one of its plugin's actions (`ruleActions`). Delivered through the outbox, in the rule's
	 * transaction: a handler checks `actionId` and ignores the actions it does not own. `config` is the rule's
	 * config, checked against the action's schema before the run. A handler must be idempotent (at least once).
	 */
	"rule.action": HookSpec<
		ProtocolRefPayload & {
			ruleRunId: string;
			ruleId: string;
			actionId: string;
			config: Record<string, unknown>;
		},
		"after"
	>;
	/**
	 * Adds template variables for a PDF export: a handler returns `{ variables: { ...payload.variables,
	 * name: value } }`. Values are plain data (strings, numbers, booleans, arrays and objects of them);
	 * the template prints them escaped. Core's own variables cannot be replaced.
	 */
	"export.pdf.context": HookSpec<
		ProtocolRefPayload & {
			version: "public" | "internal";
			variables?: Record<string, unknown>;
		},
		"before"
	>;
	/**
	 * Renders a block of a registered type for a PDF export: `inner` is core's rendering, and a
	 * handler returns the block's HTML, or calls `next()` for core's. The page runs no script and loads
	 * nothing from the network; escape what comes from users.
	 */
	"export.pdf.block": HookSpec<
		ProtocolRefPayload & {
			/** The block's type (its `lang`). */
			block: string;
			/** The block's validated front matter (empty when it has none or it is invalid). */
			attributes: Record<string, unknown>;
			/** The body as text, without the fences and the front matter. */
			body: string;
			version: "public" | "internal";
		},
		"wrap"
	>;
	/**
	 * Adds sections to a PDF export: every handler answers with its list, in the order they are printed. They
	 * may show internal parts only when `version` is `internal`. Templates get them as `sections`.
	 */
	"export.pdf.section": HookSpec<
		ProtocolRefPayload & {
			version: "public" | "internal";
			/** The language of the export. */
			locale: string;
		},
		"collect",
		PdfSection[]
	>;
	/** Additional exports stored at publish. */
	"export.publish.extra": HookSpec<
		ProtocolRefPayload & {
			/**
			 * Handlers add their exports (always public): `kind` names the stored export (such as
			 * `builtin:motions/decision:M-4`), `html` is the page body (no script runs and nothing loads
			 * from the network; escape what comes from users), and `filename` is the download name.
			 */
			extras?: { kind: string; filename: string; html: string }[];
		},
		"before"
	>;
	/** Resolves the time zone for a protocol, a type or a user. */
	"time.timezone": HookSpec<
		{ protocolId?: string; typeId?: string; userId?: string },
		"resolve",
		string
	>;
	"webhook.dispatch": HookSpec<{ event: string; webhookId: string }, "before">;
	"auth.login": HookSpec<{ userId: string }, "before" | "after">;
	/**
	 * May only deny: a handler returns `false` to deny, or `undefined` to leave the decision to the
	 * rule. Synchronous, because the permission policy is (`can`, `filter`, `accessLevel`).
	 */
	"permission.check": HookSpec<
		{
			actorId?: string;
			permission: PermissionId;
			resourceId?: string;
		},
		"resolve",
		boolean
	>;
	"attachment.upload": HookSpec<
		ProtocolRefPayload & {
			name: string;
			/** Set on the `after` event: the stored attachment. */
			attachmentId?: string;
		},
		"before" | "after"
	>;
	"attachment.delete": HookSpec<
		{ protocolId: string; attachmentId: string },
		"after"
	>;
	"plugin.enable": HookSpec<{ pluginId: PluginId }, "before" | "after">;
	"plugin.disable": HookSpec<{ pluginId: PluginId }, "before" | "after">;
	/**
	 * Emitted in the transaction that stores a plugin's settings, with the names of the keys that changed
	 * (never their values). An `after` handler gets it only for its own plugin's settings and those of a plugin
	 * it declares as a dependency; `scopeId` is set for a user or a meeting type.
	 */
	"settings.changed": HookSpec<
		{
			pluginId: PluginId;
			scope: "global" | "user" | "meetingType";
			scopeId?: string;
			changed: string[];
		},
		"after"
	>;
	/** Emitted once, when an account is first provisioned (the first login). */
	"user.created": HookSpec<
		{
			userId: string;
			username?: string;
			name: string;
			email: string;
			locale: string;
		},
		"after"
	>;
	/** Emitted at login when the OIDC claims changed. */
	"user.updated": HookSpec<
		{
			userId: string;
			changed: ("name" | "email" | "locale" | "username")[];
		},
		"after"
	>;
	"user.deleted": HookSpec<{ userId: string }, "after">;
	"mention.resolve": HookSpec<
		MentionContext & { name: string },
		"collect",
		MentionClaim
	>;
	"mention.suggest": HookSpec<
		MentionContext & { query: string },
		"collect",
		MentionClaim[]
	>;
	/**
	 * The badges of a protocol for `actor`: the signed-in reader on the protocol page, the anonymous actor on the
	 * public page (which is the same for everyone). Every handler answers with a list; the lists are joined in
	 * dependency order. It runs on every page view, so a handler must be quick.
	 */
	"protocol.badges": HookSpec<
		ProtocolRefPayload & {
			actor: {
				kind: "user" | "token" | "system" | "anonymous";
				id?: string;
			};
		},
		"collect",
		ProtocolBadge[]
	>;
	/**
	 * The people directory the lint checks mentions against: the handles of the people and people groups
	 * (archived ones flagged). Every handler answers with a list; the lists are joined.
	 */
	"lint.directory": HookSpec<Record<never, never>, "collect", DirectoryEntry[]>;
	/**
	 * What a plugin knows for the lint of one protocol: the IDs of its namespace (unknown IDs, a reopened
	 * status, a very different body), and `data` for its own lint rules and those of others. A handler
	 * gives `status` and `body` only for occurrences before that protocol that `actor` may read, and in `data`
	 * only what `actor` may see.
	 */
	"lint.occurrences": HookSpec<
		{
			protocolId: string;
			actor: {
				kind: "user" | "token" | "system" | "anonymous";
				id?: string;
			};
		},
		"collect",
		LintOccurrences
	>;
	/**
	 * Overrides whether search engines may index a page (and its downloads and its sitemap entry):
	 * `index` or `noindex`, or `undefined` to keep core's answer. The first answer by dependency
	 * order and priority wins and the source becomes `plugin`. Not asked for private responses.
	 */
	"seo.indexing": HookSpec<
		{
			page: SeoPageRef;
			core: { index: boolean; source: "instance" | "type" | "protocol" };
		},
		"resolve",
		"index" | "noindex"
	>;
	/**
	 * Extends or replaces the head data of a public page, or of the start or sign-in page of the app. Core
	 * validates the result and uses its own head when it is invalid. Index or noindex is not part of it (see
	 * `seo.indexing`), and pages of the app are always noindex.
	 */
	"seo.head": HookSpec<
		{ page: SeoPageRef | SeoAppPageRef; locale: string },
		"wrap"
	>;
	/** Changes the generated `robots.txt`; the core allow-list and the sitemap line cannot be removed. */
	"seo.robots-txt": HookSpec<RobotsTxtData, "wrap">;
	/** A search-engine setting changed: a protocol's, a meeting type's or the site settings. */
	"seo.indexing-changed": HookSpec<
		{ scope: "protocol" | "type" | "settings"; id?: string },
		"after"
	>;
}

/**
 * The hook points other plugins expose, keyed `<ns>:<name>/<point>`. A plugin augments this
 * interface to type its own points for the plugins that depend on it:
 *
 * ```ts
 * declare module "@tingbok/plugin-sdk" {
 *   interface PluginHookPoints {
 *     "builtin:todos/todo.created": HookSpec<{ todoId: string }, "after">;
 *   }
 * }
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- augmented by plugins
export interface PluginHookPoints {}

export type HookPoints = CoreHookPoints & PluginHookPoints;

/**
 * The context shared by the handlers of one `run`: a mutable object that is created empty for
 * each run and handed to every `before` handler and then to every `wrap` handler of that run, in
 * the order they run. It is never part of the payload, so it does not reach the function the hook
 * wraps or the caller, and `after`, `resolve` and `collect` handlers do not get it. A library
 * plugin augments this interface to type the helpers and values it shares:
 *
 * ```ts
 * declare module "@tingbok/plugin-sdk" {
 *   interface HookContext {
 *     someValue?: number;
 *   }
 * }
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- augmented by plugins
export interface HookContext {}

/** The names of the hook points that support a mode. */
export type HookName<M extends HookMode> = {
	[K in keyof HookPoints]: M extends HookPoints[K]["modes"] ? K : never;
}[keyof HookPoints];

/** A hook point a plugin defines itself, by `defineHook`. */
export interface HookPointRef<
	Payload = unknown,
	Modes extends HookMode = HookMode,
	Result = never,
> {
	readonly name: string;
	readonly schema: GenericSchema;
	/** Type-only. */
	readonly spec?: HookSpec<Payload, Modes, Result>;
}

/** What a manifest's `hookPoints` lists: a point the plugin exposes. */
export interface HookPointDef {
	/** The point's name inside the plugin; others register against `<ns>:<name>/<point>`. */
	name: string;
	modes?: readonly HookMode[];
	description?: I18nKey;
	/**
	 * Marks the point deprecated in this release, before it is removed or changed (from 1.0 on). Recorded
	 * in the API snapshot outside `api`, so marking it needs no version bump.
	 */
	deprecated?: boolean;
}

export interface HookOptions {
	/** Lower runs first; default 0. */
	priority?: number;
	/** Names the handler in traces and in the dead-letter list. */
	id?: string;
}

type SpecOf<K> = K extends keyof HookPoints
	? HookPoints[K]
	: K extends HookPointRef<infer P, infer M, infer R>
		? HookSpec<P, M, R>
		: HookSpec;

type PayloadOf<K> = SpecOf<K>["payload"];
type ResultOf<K> = SpecOf<K>["result"];

/** A hook point by name (core's, or another plugin's typed through `PluginHookPoints`) or handle. */
export type HookPointFor<M extends HookMode> =
	HookName<M> | HookPointRef<any, HookMode, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- a handle of any payload

/** The points whose handlers must be synchronous (the permission policy calls them without `await`). */
export type SynchronousResolveName = "permission.check";

/** The handler type of a `resolve` point: synchronous for `permission.check`, else may be async. */
export type ResolveHandler<K> = K extends SynchronousResolveName
	? (payload: Readonly<PayloadOf<K>>) => ResultOf<K> | undefined
	: (
			payload: Readonly<PayloadOf<K>>,
		) => ResultOf<K> | undefined | Promise<ResultOf<K> | undefined>;

/** What `run` takes besides the payload: the transaction of an `after` point, the `inner` call of a `wrap` point. */
export interface RunOptions<K = unknown> {
	/** The transaction an `after` point's event is recorded in; delivered only if it commits. */
	tx?: unknown;
	/**
	 * The function a `wrap` point wraps (around-advice); its result is the `run` result. The point's
	 * `before` handlers run first, then the `wrap` handlers, sharing one `HookContext`.
	 */
	inner?: (payload: Readonly<PayloadOf<K>>) => Promise<unknown>;
}

/**
 * What `run` returns: a `resolve` point gives its first value (or `undefined`), a `collect` point
 * the list of results; the other points
 * give the payload after the patches of `before` handlers, `inner`'s result or nothing.
 */
export type RunResult<K> = [ResultOf<K>] extends [never]
	? PayloadOf<K> | void
	: SpecOf<K>["modes"] extends "collect"
		? ResultOf<K>[]
		: ResultOf<K> | undefined;

/**
 * The events plugins emit, keyed `<ns>:<name>/<event>`, with their payloads. A producer types its events
 * by augmenting this interface, as for `PluginHookPoints`, so the plugins that observe them get the payload:
 *
 * ```ts
 * declare module "@tingbok/plugin-sdk" {
 *   interface PluginEvents {
 *     "builtin:meetings/agenda-changed": { protocolId: string };
 *   }
 * }
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- augmented by plugins
export interface PluginEvents {}

/** What an `after` handler learns about the event it gets, beside its payload. */
export interface DeliveredEvent {
	/**
	 * Names the occasion: the same for every delivery of one event, and never used for another. A handler that must
	 * do something only once, such as sending a message, stores it with what it did.
	 */
	readonly id: string;
}

/** What a plugin registers hooks with (`ctx.hooks`). */
export interface Hooks {
	/**
	 * Runs inside the originating transaction's preparation phase. Returns a partial patch (merged
	 * in order) or throws `HookAbort` to veto. Timeout-guarded. `context` is shared by all handlers
	 * of the run (`before` handlers first, then `wrap` handlers) and is not part of the payload.
	 */
	before<K extends HookPointFor<"before">>(
		point: K,
		handler: (
			payload: Readonly<PayloadOf<K>>,
			context: HookContext,
		) => Partial<PayloadOf<K>> | void | Promise<Partial<PayloadOf<K>> | void>,
		options?: HookOptions,
	): void;
	/**
	 * Delivered through the outbox: runs after commit, on any instance, at least once, so the
	 * handler must be idempotent; `event.id` tells a repeated delivery from a new event. Errors never reach
	 * the user action.
	 */
	after<K extends HookPointFor<"after">>(
		point: K,
		handler: (
			payload: Readonly<PayloadOf<K>>,
			event: DeliveredEvent,
		) => void | Promise<void>,
		options?: HookOptions,
	): void;
	/**
	 * Observes an event a plugin emits (`ctx.events.define`, named `<ns>:<name>/<event>`). A plugin observes
	 * its own events and those of the plugins it declares as dependencies, of any kind; anything else throws
	 * at registration. Delivered through the outbox like the `after` hook points: at least once, so the
	 * handler must be idempotent. Its payload is typed when the producer augments `PluginEvents`.
	 */
	after<K extends keyof PluginEvents>(
		event: K,
		handler: (
			payload: Readonly<PluginEvents[K]>,
			event: DeliveredEvent,
		) => void | Promise<void>,
		options?: HookOptions,
	): void;
	after(
		event: `${string}:${string}/${string}`,
		handler: (
			payload: Readonly<Record<string, unknown>>,
			event: DeliveredEvent,
		) => void | Promise<void>,
		options?: HookOptions,
	): void;
	/**
	 * Around-advice for functions that declare themselves wrappable. `context` is the object the
	 * run's `before` handlers saw (they run first); it is not part of the payload. `next` answers what the
	 * point declares as its result.
	 */
	wrap<
		K extends HookPointFor<"wrap">,
		R = [ResultOf<K>] extends [never] ? unknown : ResultOf<K>,
	>(
		point: K,
		handler: (
			next: (payload?: PayloadOf<K>) => Promise<R>,
			payload: Readonly<PayloadOf<K>>,
			context: HookContext,
		) => Promise<R>,
		options?: HookOptions,
	): void;
	/**
	 * Computes a value: the first handler returning something other than `undefined` wins
	 * (dependency order, then priority).
	 */
	resolve<K extends HookPointFor<"resolve">>(
		point: K,
		handler: ResolveHandler<K>,
		options?: HookOptions,
	): void;
	/**
	 * Collects a value from every handler: the results that are not `undefined`, in order. A
	 * handler that fails is logged and skipped, as for `resolve`.
	 */
	collect<K extends HookPointFor<"collect">>(
		point: K,
		handler: ResolveHandler<K>,
		options?: HookOptions,
	): void;
	/**
	 * Fires a point, for a point the plugin defines (`defineHook`) or a core point: a `before`
	 * point returns the payload after the handlers' patches (a `HookAbort` vetoes), a `resolve`
	 * point its first value, a `wrap` point `inner`'s result, and an `after` point records its
	 * event in `options.tx`.
	 */
	run<K extends HookPointFor<HookMode>>(
		point: K,
		payload: PayloadOf<K>,
		options?: RunOptions<K>,
	): Promise<RunResult<K>>;
	/** Exposes one of the plugin's own hook points; the handle types the payload. */
	defineHook<S extends GenericSchema>(
		name: string,
		schema: S,
	): HookPointRef<InferOutput<S>, HookMode, unknown>;
}
