/*
 * The syntax contribution contract: what a plugin adds to the document format (block types,
 * checkbox states, inline triggers, shorthand, identity namespaces, lint rules, transforms), and
 * the node nesting and access vocabulary around it.
 *
 * The tree, context and diagnostic types below are the contract's structural minimum. The
 * document format engine refines them in place; plugins only read them.
 */
import type { GenericSchema } from "valibot";
import type { I18nKey } from "../i18n/types.ts";
import type { Temporal } from "../time/index.ts";

/** Whether a part of a document is for everyone who may read the protocol, or internal only. */
export type NodeAccess = "public" | "internal";

/** A node of the document tree. Every node handed to a plugin carries its `access`. */
export interface SyntaxNode {
	type: string;
	access: NodeAccess;
	children?: SyntaxNode[];
	[key: string]: unknown;
}

export interface SyntaxRoot extends SyntaxNode {
	type: "root";
	children: SyntaxNode[];
}

/** The parsed protocol the lint passes, quick fixes and transforms work on. */
export type ProtocolTree = SyntaxRoot;

export type ProtocolStatus =
	"planned" | "in-progress" | "draft" | "publishing" | "published";

export type DiagnosticLevel = "info" | "warn" | "error" | "critical";

export interface Diagnostic {
	/** `<pluginId>/<rule>`, optionally with `:<instance>`. */
	ruleId: string;
	/** Always the rule's declared level, set by the host. */
	level: DiagnosticLevel;
	anchor: {
		startLine: number;
		endLine: number;
		/** UTF-16 offsets into the document text. */
		offsets: { start: number; end: number };
	};
	message: { key: string; inputs: Record<string, unknown> };
	suppression?: {
		reason?: string;
		scope: "instance" | "agenda-item" | "node" | "block";
	};
}

/** What a plugin returns: the host sets `level` and runs the suppression pass. */
export type PluginDiagnostic = Omit<Diagnostic, "level" | "suppression">;

/** What every pure, isomorphic function of a contribution may read. */
export interface Context {
	locale: string;
	timeZone: string;
}

export type LintContext = Context;

/**
 * The lint data of plugins, keyed by plugin ID. A plugin gives its own with its answer to the `lint.occurrences`
 * point, and augments this interface to type it for its rules and for those of others:
 *
 * ```ts
 * declare module "@tingbok/plugin-sdk" {
 *   interface PluginLintData {
 *     "acme:budget": { limit: number };
 *   }
 * }
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- augmented by plugins
export interface PluginLintData {}

/** What the enabled plugins gave the lint of one protocol. A plugin that is off, or gave nothing, has no entry. */
export type LintData = Readonly<
	Partial<PluginLintData> & Record<string, unknown>
>;

export interface RuleContext extends LintContext {
	protocol: {
		id: string;
		date: Temporal.PlainDate | Temporal.PlainDateTime;
		status: ProtocolStatus;
	};
	type: { id: string; shortName: string };
	/** A snapshot of the plugin's own global and meeting-type settings, never secret ones. */
	settings: unknown;
	/** The people directory: handles and names, with the archived ones marked. */
	readonly directory: readonly DirectoryEntry[];
	/** What the enabled plugins gave for this protocol, by plugin ID: a rule's own plugin, and any other. */
	readonly data: LintData;
}

/** A person of the people directory, as the lint rules and the quick fixes see it. */
export interface DirectoryEntry {
	readonly name: string;
	readonly archived?: boolean;
}

/**
 * An ID that another protocol used. `status` and `body` are given only for occurrences in protocols before
 * the linted one that the reader may read, earliest first.
 */
export interface EarlierOccurrence {
	readonly id: string;
	readonly protocolId: string;
	readonly status?: string;
	readonly body?: string;
}

/**
 * What a plugin answers the `lint.occurrences` point with: the IDs it knows in its namespace, data for lint
 * rules, or both.
 */
export type LintOccurrences = (
	| {
			readonly namespace: string;
			/** Every ID the plugin knows in the namespace. */
			readonly occurrences: readonly EarlierOccurrence[];
	  }
	| { readonly namespace?: undefined; readonly occurrences?: undefined }
) & {
	/**
	 * What lint rules and quick fixes read as `ctx.data["<plugin id>"]`. It is sent to the browser of whoever
	 * edits the protocol, so it is plain JSON and holds only what `actor` may see. The plugin that owns the
	 * `motion` block gives a `MotionLintData`, which the core rules about motions read.
	 */
	readonly data?: unknown;
};

/** An attachment of the protocol: its name, who may read it, and its media type. */
export interface AttachmentEntry {
	readonly name: string;
	readonly access: NodeAccess;
	readonly mime: string;
}

/** A calendar date, a date with its time, or a field that takes either (the core `date` and `end`). */
export type DateFieldKind = "date" | "datetime" | "either";

/**
 * The vocabulary that the core quick fixes choose their candidates from. Plain data, so the browser
 * and the server hold the same values.
 */
export interface QuickFixVocabulary {
	/** The front-matter keys of the protocol, and of each enabled block type by its `lang`. */
	readonly keys: {
		readonly protocol: readonly string[];
		readonly blocks: Readonly<Record<string, readonly string[]>>;
	};
	/** The date and date-time fields of the protocol, and of each block type, by key. */
	readonly dateFields: {
		readonly protocol: Readonly<Record<string, DateFieldKind>>;
		readonly blocks: Readonly<
			Record<string, Readonly<Record<string, DateFieldKind>>>
		>;
	};
	/** The registered task statuses: the checkbox character and the status identifier. */
	readonly statuses: readonly {
		readonly char: string;
		readonly status: string;
	}[];
	/** The bare flags that core knows. */
	readonly flags: readonly string[];
	/** The `lang`s and aliases of the enabled block types. */
	readonly blockNames: readonly string[];
	/** The node kind of each enabled block type, by `lang`. */
	readonly kindOfLang: Readonly<Record<string, string>>;
	/** The node kind of task lines, when a plugin owns them. */
	readonly taskLineKind?: string;
	/** For each registered node kind, the kinds of the ancestors that forbid it to stand inside them. */
	readonly forbiddenAncestors: Readonly<Record<string, readonly string[]>>;
	/** The defined motion categories. */
	readonly categories: readonly string[];
	/** The people who can propose a motion, by handle, or by name for those without one. */
	readonly proposers: readonly string[];
}

export interface QuickFixContext extends RuleContext {
	now(): Temporal.Instant;
	/** When the protocol first became a draft (`drafted_at`); absent until then. */
	readonly draftedAt?: Temporal.Instant;
	/** The attendees of the protocol, by name. */
	readonly attendees: readonly string[];
	/** The IDs that earlier protocols used. */
	readonly earlierOccurrences: readonly EarlierOccurrence[];
	/** The attachments of the protocol. */
	readonly attachments: readonly AttachmentEntry[];
	/** The vocabulary the candidates of the fixes come from. */
	readonly vocabulary: QuickFixVocabulary;
}

/**
 * A fix's label as a message reference: the message's key and its inputs. The host renders it in the
 * reader's locale, the same way it renders a diagnostic's message, so a fix stays pure and locale-free.
 */
export interface QuickFixLabel {
	readonly key: string;
	readonly inputs: Readonly<Record<string, unknown>>;
}

export interface QuickFix {
	/** Stable within the rule. */
	id: string;
	label: QuickFixLabel;
	apply(tree: ProtocolTree, ctx: QuickFixContext): ProtocolTree | void;
}

export interface IndexContext extends Context {
	/** `live` on every index run; `compile` when reconciling a draft (the projection must equal the text). */
	mode: "live" | "compile";
	protocolId: string;
}

/** The context of the shorthand expander: the locale and zone, and the clock's instant that "today" is taken from. */
export interface ExpandContext extends Context {
	now: Temporal.Instant;
}

export interface SaveContext extends Context {
	protocolId: string;
}

/**
 * What the ID pass asks an identity owner for a node without an ID: the node's kind and, for a
 * front-matter entry, the list key and the entry's data (a person entry and a guest entry differ).
 */
export interface IdentityRequest extends SaveContext {
	readonly namespace: string;
	readonly kind: "block" | "taskline" | "entry";
	/** The block's `lang`, for a block. */
	readonly lang?: string;
	/** The front-matter key of the list, for an entry. */
	readonly key?: string;
	/** The entry's data, for an entry. */
	readonly entry?: Readonly<Record<string, unknown>>;
}

/** The server part of an identity: answers the ID pass for the nodes of its namespace (see `ctx.identity`). */
export type IdentityAssign = (
	request: IdentityRequest,
) => Promise<string | undefined>;

/** `<pluginId>/<lang>` for a block type; `core/internal` for internal parts; `*` for any kind. */
export type NodeKind = string;

/**
 * Where a node may appear and what it may contain, at any depth. For every registered ancestor
 * `Y` of a node `X`, `X` inside `Y` is allowed iff neither side denies it and at least one side
 * allows it. The default is "not allowed".
 */
export interface NestingRules {
	/** Ancestors this node may (not) appear in. */
	inside?: { allow?: NodeKind[]; deny?: NodeKind[] };
	/** Descendants that may (not) appear in this node. */
	contains?: { allow?: NodeKind[]; deny?: NodeKind[] };
}

export interface LintRuleDef {
	/** `<pluginId>/<rule>`, in the plugin's own namespace. */
	id: string;
	/** Info, warn and error can always be suppressed, critical never. */
	level: DiagnosticLevel;
	/** `dynamic`: diagnostics may carry `:<instance>`. Default `static`. */
	instances?: "static" | "dynamic";
	/** `block` rules run once per agenda block, `document` rules once on the combined tree. Default `document`. */
	scope?: "block" | "document";
	/** Former IDs of this rule that suppressions may still name. */
	aliases?: string[];
	/** Pure and isomorphic; omitted for a rule reported only by `lintBody`. */
	check?(tree: SyntaxRoot, ctx: RuleContext): PluginDiagnostic[];
	/** Optional fixes for one diagnostic, pure and isomorphic. */
	quickFixes?(
		diagnostic: Diagnostic,
		tree: ProtocolTree,
		ctx: QuickFixContext,
	): QuickFix[];
}

export interface CheckboxState {
	/** The character between the brackets: `- [>] …`. */
	char: string;
	/** The identifier, in kebab-case. */
	status: string;
	/** Shown before the text of a task with this status. */
	label: I18nKey;
	/** Shown beside the label: a name of the SDK's icon set, or the path data of your own drawing. */
	icon?: string;
}

export interface InlineTrigger {
	trigger: string;
	pattern: RegExp;
	toNode: (match: RegExpMatchArray) => SyntaxNode;
}

export interface Abbreviation {
	/** Defaults to the block's `lang`. */
	name?: string;
	aliases?: string[];
	positional?: { pattern: RegExp; field: string }[];
	/** An enum word sets the named field to the word. */
	enums?: Record<string, string>;
	/** A value converter per field, run before the schema; a date field without one uses the core resolver. */
	resolvers?: Record<string, (raw: string, ctx: ExpandContext) => unknown>;
	/** The field that `@name` writes: a list takes several, a text field the handle as typed. */
	mention?: string;
	/** A datetime field that a time of day (`18:00`) completes, after the date it holds. */
	timeField?: string;
	form?: "fence" | "taskline" | ((data: unknown) => "fence" | "taskline");
}

export interface Identity {
	/** `T`, `M`, … */
	namespace: string;
	/**
	 * Called for nodes without an id (server). Returns the id, or `undefined` when the node or
	 * front-matter entry is not of this namespace's kind and gets none.
	 */
	assign(ctx: SaveContext): Promise<string | undefined>;
	/** This namespace owns every task line without an `{#id}` (core owns the status characters). */
	taskLines?: boolean;
	/**
	 * What a reader sees for a reference `[[ID]]` of this namespace, such as `referenceLink(id, href)`.
	 * `undefined` leaves the reference as written. It runs on the server and in the browser, for every
	 * reader, so it only knows the ID: it cannot tell whether the item exists or who may see it.
	 */
	resolve?(id: string, ctx: Context): SyntaxNode | undefined;
	/** `compile`: items exist only from a compile of their protocol onwards. Default `live`. */
	activation?: "live" | "compile";
	/** Binds a namespace owned by a required dependency to this plugin's front-matter entries. */
	attach?: { namespace: string; at: { frontmatter: string } };
	/** Binds the namespace to front-matter list entries instead of a block, e.g. `attendees[*]`. */
	at?: { frontmatter: string };
}

/**
 * The documentation of a block type. The host's cheat sheet (`/docs/cheat-sheet`) shows it while the
 * plugin runs, next to what it reads from the contribution itself (the names, the fields, the form).
 */
export interface BlockDocs {
	/** What the block is for, in one or two sentences. */
	description: I18nKey;
	/** A complete example as a protocol holds it: the fence with its lines. */
	example: string;
	/** One line of the block's shorthand, ready to expand; only with an `abbreviation`. */
	shorthand?: string;
}

export interface SyntaxContribution {
	// Block types: fenced blocks with YAML front matter
	/** `motion`, `meeting`, … */
	lang?: string;
	aliases?: string[];
	/** The meaning of undelimited content; `text` only with `body: "text"`. */
	bare?: "yaml" | "markdown" | "text";
	/** `none` makes a body an error; `text` is raw text in the plugin's own syntax. */
	body?: "none" | "text" | "markdown";
	/** Where this node may appear and what it may contain. Default: no nesting at all. */
	nesting?: NestingRules;
	/** Validation and generated forms; mandatory for block types. */
	schema?: GenericSchema;
	/** `body` is a tree for `body: "markdown"`, the raw string for `body: "text"`. */
	toNode?(data: unknown, body: SyntaxRoot | string): SyntaxNode;
	/** `body: "text"` only; positions are relative to the body. */
	lintBody?(body: string, data: unknown, ctx: LintContext): PluginDiagnostic[];
	/** `body: "text"` only; plain text for search, default: the body verbatim. */
	bodyText?(body: string, data: unknown): string;
	/** Toolbar and slash palette entry. */
	insert?: {
		label: I18nKey;
		/** A name of the SDK's icon set, or the path data of your own drawing in a 16 × 16 view box. */
		icon: string;
		order: number;
		defaultData?: unknown;
	};
	/** The block type's entry in the cheat sheet. Built-in block types always have one. */
	docs?: BlockDocs;
	/** Projection into plugin tables (server). */
	index?(tree: SyntaxRoot, ctx: IndexContext): Promise<void>;

	// Syntax extensions
	checkboxStates?: CheckboxState[];
	inlineTriggers?: InlineTrigger[];

	// Editor shorthand
	abbreviation?: Abbreviation;

	// Identity across protocols
	identity?: Identity;

	// Lint rules
	lintRules?: LintRuleDef[];

	/**
	 * Post-parse passes, such as a total that a block shows. They change a copy of the tree that is displayed
	 * (the preview, the read-only pages, the PDF) or given to `index`; the text never changes. A pass may
	 * change what the top-level nodes hold, but not add, remove, move or retype top-level nodes. For the
	 * public version the tree holds the public parts only.
	 */
	transforms?: ((tree: SyntaxRoot, ctx: Context) => void)[];
}

/** Checks what whoever the code acts for may do with a protocol (`ctx.access`); the system may do everything. */
export interface AccessChecker {
	/** Whether they may read the protocol at all (its public version). */
	canRead(protocolId: string): Promise<boolean>;
	canReadInternal(protocolId: string): Promise<boolean>;
	/**
	 * Whether they hold `core:protocol.edit` on the protocol, whatever its status: a published
	 * protocol has editors too, although its text is frozen.
	 */
	canEdit(protocolId: string): Promise<boolean>;
}
