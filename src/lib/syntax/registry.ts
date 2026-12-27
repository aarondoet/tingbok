/**
 * The syntax registry: the syntax contributions of core and of the enabled plugins,
 * checked for conflicts when they are registered. A conflict is an error that names every
 * problem, so a plugin that clashes with another never starts with an ambiguous syntax.
 *
 * The registry gives the parser its status characters and inline triggers, and the fingerprint
 * of its parse rules (the block cache is keyed by it). Core's status characters and the core
 * inline triggers `@`, `#` and `[[` are registered under the owner `core`.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type { LintRuleDef, SyntaxContribution } from "@tingbok/plugin-sdk";
import { DIAGNOSTIC_LEVELS } from "./diagnostics.ts";
import type { BlockTable } from "./fences.ts";
import { type ParseOptions, parserFingerprint } from "./parse.ts";
import { CORE_TRIGGERS, type InlineRule } from "./inline.ts";
import { CORE_INTERNAL_BLOCK, INTERNAL_LANG } from "./internal.ts";
import { CORE_STATUSES, type StatusEntry, STATUS_NAME } from "./taskline.ts";
import {
	buildNestingMatrix,
	kindOf,
	type NestingEntry,
	type NestingMatrix,
} from "./nesting.ts";

/** A contribution with the id of the plugin that made it (`core` for core's own). */
export interface Registration {
	pluginId: string;
	contribution: SyntaxContribution;
}

/** Front-matter keys and attribute keys that core claims: a plugin field may not use them. */
export const RESERVED_FIELDS: readonly string[] = ["lint-ignore", "reason"];

/** A rule ID's part after the plugin's namespace: kebab-case. */
const RULE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Every conflict the registry found, in one error. */
export class SyntaxRegistryError extends Error {
	readonly problems: readonly string[];

	constructor(problems: readonly string[]) {
		super(
			`The syntax contributions conflict:\n${problems.map((p) => `- ${p}`).join("\n")}`,
		);
		this.name = "SyntaxRegistryError";
		this.problems = problems;
	}
}

/** What the parser takes from the registry. */
export interface RegistryParseOptions extends ParseOptions {
	statuses: readonly StatusEntry[];
	inlineTriggers: readonly InlineRule[];
	blocks: BlockTable;
}

/** The registry built from a set of registrations. */
export interface SyntaxRegistry {
	/** Every registration, in registration order (the ID assignment pass reads the identities). */
	readonly registrations: readonly Registration[];
	/** The task-line statuses (character and identifier): core's and the plugins'. */
	readonly statuses: readonly StatusEntry[];
	/** The plugins' inline triggers, in registration order. */
	readonly inlineTriggers: readonly InlineRule[];
	/** What `parse` and `parseBlocks` take. */
	readonly parseOptions: RegistryParseOptions;
	/** The registration of the block type a `lang` or an alias names. */
	blockFor(name: string): Registration | undefined;
	/** The registration whose shorthand answers to a name (case-insensitive), if it declares one. */
	abbreviationFor(name: string): Registration | undefined;
	/** The fingerprint of the parse rules: the block cache is cleared when it changes. */
	fingerprint(): string;
	/** The effective nesting matrix ; its conflicts are the pairs that deny wins over an allow. */
	readonly nesting: NestingMatrix;
	/** The plugin that owns task lines, if one does: its task lines have its kind. */
	readonly taskLineOwner?: Registration;
}

/** The code point count of a text: a status character is exactly one. */
function isOneCharacter(value: string): boolean {
	const code = value.codePointAt(0);
	return code !== undefined && String.fromCodePoint(code) === value;
}

/** The field names of a Valibot object schema (its `entries`), or none. */
function fieldsOf(contribution: SyntaxContribution): string[] {
	const entries = (contribution.schema as { entries?: object } | undefined)
		?.entries;
	return entries === undefined ? [] : Object.keys(entries);
}

/** Whether a declared rule ID (or alias) is `<pluginId>/<kebab-case>`; declared IDs carry no instance part. */
function inNamespace(id: string, pluginId: string): boolean {
	const prefix = `${pluginId}/`;
	return id.startsWith(prefix) && RULE_NAME.test(id.slice(prefix.length));
}

/** Registers the owner of a name, and records a conflict when another owner holds it. */
function claim(
	owners: Map<string, string>,
	problems: string[],
	what: string,
	name: string,
	pluginId: string,
): void {
	const held = owners.get(name);
	if (held === undefined) {
		owners.set(name, pluginId);
	} else {
		problems.push(`${what} "${name}" is claimed by ${held} and ${pluginId}`);
	}
}

/** The checks of one registration that need no other registration. */
function checkOwn(
	registration: Registration,
	problems: string[],
	blockNames: Map<string, string>,
	abbreviationNames: Map<string, string>,
): void {
	const { pluginId, contribution: c } = registration;
	const who = `plugin ${pluginId}`;
	if (c.lang !== undefined) {
		if (c.schema === undefined) {
			problems.push(`${who}: block type "${c.lang}" has no schema`);
		}
		const hasText = c.body === "text";
		if (c.bare === "text" && !hasText) {
			problems.push(
				`${who}: block type "${c.lang}" has bare text without body text`,
			);
		}
		if (c.bare === "markdown" && hasText) {
			problems.push(
				`${who}: block type "${c.lang}" has markdown bare content with body text`,
			);
		}
		claim(blockNames, problems, "block type", c.lang, pluginId);
	}
	for (const alias of c.aliases ?? []) {
		claim(blockNames, problems, "block alias", alias, pluginId);
	}
	if (c.lang === undefined && (c.aliases ?? []).length > 0) {
		problems.push(`${who}: aliases without a block type`);
	}
	if (
		c.body !== "text" &&
		(c.lintBody !== undefined || c.bodyText !== undefined)
	) {
		problems.push(`${who}: lintBody and bodyText need body: "text"`);
	}
	if (c.docs !== undefined) {
		if (c.lang === undefined) {
			problems.push(`${who}: docs without a block type`);
		}
		if (c.docs.shorthand !== undefined && c.abbreviation === undefined) {
			problems.push(`${who}: a documented shorthand needs an abbreviation`);
		}
	}
	for (const field of fieldsOf(c)) {
		if (RESERVED_FIELDS.includes(field)) {
			problems.push(`${who}: the field "${field}" is reserved by core`);
		}
	}
	if (c.abbreviation !== undefined) {
		const name = c.abbreviation.name ?? c.lang;
		if (name === undefined) {
			problems.push(`${who}: an abbreviation needs a name or a block type`);
		} else {
			claim(abbreviationNames, problems, "abbreviation", name, pluginId);
		}
		for (const alias of c.abbreviation.aliases ?? []) {
			claim(abbreviationNames, problems, "abbreviation alias", alias, pluginId);
		}
	}
	for (const state of c.checkboxStates ?? []) {
		if (!isOneCharacter(state.char)) {
			problems.push(
				`${who}: checkbox state ${JSON.stringify(state.char)} is not one character`,
			);
		}
		if (!STATUS_NAME.test(state.status)) {
			problems.push(
				`${who}: status ${JSON.stringify(state.status)} is not kebab-case`,
			);
		}
	}
	for (const rule of c.lintRules ?? []) {
		for (const id of [rule.id, ...(rule.aliases ?? [])]) {
			if (!inNamespace(id, pluginId)) {
				problems.push(
					`${who}: lint rule "${id}" is not in the plugin's namespace or not kebab-case`,
				);
			}
		}
		checkRuleShape(rule, c, who, problems);
	}
}

/** A lint rule's level, scope and instances take the declared values, and a rule has a check or a `lintBody`. */
function checkRuleShape(
	rule: LintRuleDef,
	c: SyntaxContribution,
	who: string,
	problems: string[],
): void {
	if (!(DIAGNOSTIC_LEVELS as readonly string[]).includes(rule.level)) {
		problems.push(
			`${who}: lint rule "${rule.id}" has no level of info, warn, error or critical`,
		);
	}
	if (rule.scope !== undefined && !["block", "document"].includes(rule.scope)) {
		problems.push(
			`${who}: lint rule "${rule.id}" has no scope of block or document`,
		);
	}
	if (
		rule.instances !== undefined &&
		!["static", "dynamic"].includes(rule.instances)
	) {
		problems.push(
			`${who}: lint rule "${rule.id}" has no instances of static or dynamic`,
		);
	}
	if (rule.check === undefined && c.lintBody === undefined) {
		problems.push(
			`${who}: lint rule "${rule.id}" has no check, and its block type has no lintBody to report it`,
		);
	}
}

/** Creates the registry; throws `SyntaxRegistryError` listing every conflict. */
export function createSyntaxRegistry(
	registrations: readonly Registration[],
): SyntaxRegistry {
	const all = registrations;
	const problems: string[] = [];
	const blockNames = new Map<string, string>();
	const abbreviationNames = new Map<string, string>();
	const checkboxChars = new Map<string, string>();
	const statusNames = new Map<string, string>();
	const triggers = new Map<string, string>();
	const namespaces = new Map<string, string>();
	const frontMatterKeys = new Map<string, string>();
	const taskLineOwners = new Map<string, string>();
	const lintRules = new Map<string, string>();
	const blockByName = new Map<string, Registration>();

	// Core owns its status characters, its triggers and the reserved `internal` fence; a plugin that
	// claims one clashes with core.
	for (const entry of CORE_STATUSES) {
		checkboxChars.set(entry.char, "core");
		statusNames.set(entry.status, "core");
	}
	for (const trigger of CORE_TRIGGERS) {
		triggers.set(trigger, "core");
	}
	blockNames.set(INTERNAL_LANG, "core");
	blockByName.set(INTERNAL_LANG, CORE_INTERNAL_BLOCK);
	for (const registration of all) {
		checkOwn(registration, problems, blockNames, abbreviationNames);
	}
	for (const registration of all) {
		const { pluginId, contribution: c } = registration;
		for (const name of [c.lang, ...(c.aliases ?? [])]) {
			if (name !== undefined) {
				blockByName.set(name, registration);
			}
		}
		for (const state of c.checkboxStates ?? []) {
			claim(checkboxChars, problems, "checkbox state", state.char, pluginId);
			claim(statusNames, problems, "status", state.status, pluginId);
		}
		for (const trigger of c.inlineTriggers ?? []) {
			claim(triggers, problems, "inline trigger", trigger.trigger, pluginId);
		}
		if (c.identity?.taskLines === true) {
			claim(
				taskLineOwners,
				problems,
				"task-line owner",
				"task lines",
				pluginId,
			);
			if (c.lang === undefined) {
				problems.push(
					`plugin ${pluginId}: the task-line owner needs a block type (its task lines take its kind)`,
				);
			}
		}
		if (c.identity !== undefined && c.identity.attach === undefined) {
			claim(
				namespaces,
				problems,
				"identity namespace",
				c.identity.namespace,
				pluginId,
			);
		}
		const key = c.identity?.at?.frontmatter;
		if (key !== undefined) {
			if (RESERVED_FIELDS.includes(key)) {
				problems.push(
					`plugin ${pluginId}: the front-matter key "${key}" is reserved by core`,
				);
			}
			claim(frontMatterKeys, problems, "front-matter key", key, pluginId);
		}
		for (const rule of c.lintRules ?? []) {
			claim(lintRules, problems, "lint rule", rule.id, pluginId);
			for (const alias of rule.aliases ?? []) {
				claim(lintRules, problems, "lint rule alias", alias, pluginId);
			}
		}
	}
	for (const registration of all) {
		const attach = registration.contribution.identity?.attach;
		if (attach !== undefined && !namespaces.has(attach.namespace)) {
			problems.push(
				`plugin ${registration.pluginId}: the namespace "${attach.namespace}" to attach is not registered`,
			);
		}
	}
	if (problems.length > 0) {
		throw new SyntaxRegistryError(problems);
	}

	// The nesting matrix covers core's internal scope and every contribution with a kind; a rule
	// naming a kind that is not registered matches nothing (a disabled plugin).
	const nestingEntries: NestingEntry[] = [CORE_INTERNAL_BLOCK, ...all].flatMap(
		(registration) => {
			const kind = kindOf(registration);
			return kind === undefined
				? []
				: [{ kind, rules: registration.contribution.nesting ?? {} }];
		},
	);
	const nesting = buildNestingMatrix(nestingEntries);
	const taskLineOwner = all.find(
		(r) => r.contribution.identity?.taskLines === true,
	);

	const statuses: StatusEntry[] = [
		...CORE_STATUSES,
		...all.flatMap((r) =>
			(r.contribution.checkboxStates ?? []).map((s) => ({
				char: s.char,
				status: s.status,
				label: s.label,
				...(s.icon === undefined ? {} : { icon: s.icon }),
			})),
		),
	];
	const inlineTriggers = all.flatMap(
		(r) => r.contribution.inlineTriggers ?? [],
	) as InlineRule[];
	// The block types decide how a fence is read, so every name and mode is part of the fingerprint.
	const blockRules = JSON.stringify(
		[CORE_INTERNAL_BLOCK, ...all]
			.filter((r) => r.contribution.lang !== undefined)
			.map((r) => [
				r.pluginId,
				r.contribution.lang,
				r.contribution.aliases ?? [],
				r.contribution.bare ?? "markdown",
				r.contribution.body ?? "markdown",
			]),
	);
	const blockFor = (name: string) => blockByName.get(name);
	const abbreviationByName = new Map<string, Registration>();
	for (const registration of all) {
		const abbreviation = registration.contribution.abbreviation;
		if (abbreviation !== undefined) {
			// checkOwn rejected an abbreviation without a name, so the name here is a string.
			const names = [
				abbreviation.name ?? (registration.contribution.lang as string),
				...(abbreviation.aliases ?? []),
			];
			for (const name of names) {
				abbreviationByName.set(name.toLowerCase(), registration);
			}
		}
	}
	const abbreviationFor = (name: string) =>
		abbreviationByName.get(name.toLowerCase());
	const blocks: BlockTable = { find: blockFor, fingerprint: blockRules };
	const parseOptions: RegistryParseOptions = {
		statuses,
		inlineTriggers,
		blocks,
	};
	return {
		registrations: all,
		statuses,
		inlineTriggers,
		parseOptions,
		blockFor,
		abbreviationFor,
		fingerprint: () => parserFingerprint(statuses, inlineTriggers, blockRules),
		nesting,
		taskLineOwner,
	};
}
