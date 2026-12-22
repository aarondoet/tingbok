/*
 * The manifest: pure data that describes a plugin to the build, the server and the browser.
 */
import type { GenericSchema, ObjectEntries, ObjectSchema } from "valibot";
import type { I18nKey } from "../i18n/types.ts";
import type { SyntaxContribution } from "../syntax/types.ts";
import type { SettingsSchemas } from "./context.ts";
import { type ManifestIssue, ManifestValidationError } from "./errors.ts";
import type { HookPointDef } from "./hooks.ts";
import { isPluginId, type PluginId } from "./id.ts";
import { type PermissionDef, ruleFitsScope } from "./permissions.ts";
import { isValidRange, isValidVersion } from "./version.ts";

/** Dependency kinds, each mapping a plugin id to an npm-style range (`*` = any). */
export interface PluginDependencies {
	/** The plugin cannot start without a satisfying version. */
	required?: Record<PluginId, string>;
	/** Used if present and satisfying; affects the startup order. */
	optional?: Record<PluginId, string>;
	/** Not a dependency: the admin UI suggests enabling or updating. */
	recommended?: Record<PluginId, string>;
}

export interface PluginManifest<S extends SettingsSchemas = SettingsSchemas> {
	id: PluginId;
	/** SemVer 2.0, pre-releases allowed. */
	version: string;
	/** The SDK range the plugin works with, e.g. `^1.0.0`. */
	apiVersion: string;
	/** A reference to one of the plugin's own messages, so language packs can translate it. */
	title: I18nKey;
	description: I18nKey;
	dependencies?: PluginDependencies;
	/** Namespaced `<pluginId>.<action>`; may declare `impliedBy`. */
	permissions?: PermissionDef[];
	/** Hook points this plugin exposes. */
	hookPoints?: HookPointDef[];
	/**
	 * Rule actions this plugin runs for a meeting type's rules. The editor lists them and builds each action's
	 * config form from its schema; the host hands the run to the plugin through the `rule.action` hook.
	 */
	ruleActions?: RuleActionDef[];
	settings?: S;
	/** Front-matter keys this plugin owns. */
	frontmatter?: Record<string, GenericSchema>;
	/**
	 * What the plugin adds to the document format. A plugin with more than one block type lists one
	 * contribution for each; read them with `syntaxContributions`.
	 */
	syntax?: SyntaxContribution | readonly SyntaxContribution[];
	/** Localized markdown pages for `/docs`. */
	docs?: { dir: string };
	/**
	 * Environment variables the plugin reads, by name (`ctx.env`). The host collects them at build time and checks
	 * them at startup, with the rest of the configuration; the operator sets them as any other variable.
	 */
	env?: PluginEnv;
}

/**
 * What a plugin's environment variable holds, and how the host checks it at startup:
 * - `text`: the value with surrounding spaces removed, or undefined when it is unset or empty;
 * - `outbound`: an outgoing allow-list (ADR 0067), read by `ctx.http`. A plugin declares at most one.
 */
export type PluginEnvKind = "text" | "outbound";

/** One environment variable of a plugin (`manifest.env`). */
export interface PluginEnvVariable {
	kind: PluginEnvKind;
	/**
	 * A confidential value (`text` only). The operator may give it as the variable, as a file named in
	 * `NAME_FILE`, or as a mounted secret in the secrets directory, as for the host's own secrets.
	 */
	secret?: boolean;
}

/** A plugin's environment variables, by name. Names are upper case and never end in `_FILE`. */
export type PluginEnv = Readonly<Record<string, PluginEnvVariable>>;

const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;
const ENV_KINDS: readonly string[] = ["text", "outbound"];

/** The syntax contributions of a manifest: none, the one it declares, or each of its list. */
export function syntaxContributions(
	manifest: Pick<PluginManifest, "syntax">,
): readonly SyntaxContribution[] {
	const { syntax } = manifest;
	if (syntax === undefined) return [];
	return Array.isArray(syntax)
		? (syntax as readonly SyntaxContribution[])
		: [syntax as SyntaxContribution];
}

/** A rule action a plugin offers: its id, its label and the schema of the config a rule stores with it. */
export interface RuleActionDef {
	/** `<pluginId>/<name>`: the plugin's own namespace, as the rule's action id. */
	id: string;
	/** A reference to one of the plugin's own messages, shown in the rule editor. */
	label: I18nKey;
	/** The Valibot schema of the action's config. */
	config: GenericSchema;
}

const DEPENDENCY_KINDS = ["required", "optional", "recommended"] as const;
const RULE_ACTION_TAIL = /^[a-z0-9][a-z0-9-]*$/;
const PERMISSION_TAIL = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)*$/;
const HOOK_POINT_NAME = /^[a-z0-9][a-z0-9.-]*$/;

function isMessage(value: unknown): value is I18nKey {
	return (
		typeof value === "function" &&
		typeof (value as { key?: unknown }).key === "string"
	);
}

/** A Valibot schema (it has the `kind` a schema object carries). */
function isSchema(value: unknown): value is GenericSchema {
	return (
		typeof value === "object" &&
		value !== null &&
		(value as { kind?: unknown }).kind === "schema"
	);
}

/** Every problem of a manifest; empty when it is valid. */
export function manifestIssues(manifest: PluginManifest): ManifestIssue[] {
	const issues: ManifestIssue[] = [];
	const add = (issue: ManifestIssue) => issues.push(issue);

	if (!isPluginId(manifest.id)) {
		add({
			code: "invalid-id",
			path: "id",
			message: `"${String(manifest.id)}" is not a plugin id: use <namespace>:<name> with lowercase letters, digits and hyphens`,
		});
	}
	if (!isValidVersion(manifest.version)) {
		add({
			code: "invalid-version",
			path: "version",
			message: `"${String(manifest.version)}" is not a SemVer 2.0 version`,
		});
	}
	if (!isValidRange(manifest.apiVersion)) {
		add({
			code: "invalid-range",
			path: "apiVersion",
			message: `"${String(manifest.apiVersion)}" is not a version range`,
		});
	}
	for (const field of ["title", "description"] as const) {
		if (!isMessage(manifest[field])) {
			add({
				code: "invalid-field",
				path: field,
				message: "must be a message reference such as m.title",
			});
		}
	}

	const seenDependencies = new Set<string>();
	for (const kind of DEPENDENCY_KINDS) {
		for (const [id, range] of Object.entries(
			manifest.dependencies?.[kind] ?? {},
		)) {
			const path = `dependencies.${kind}.${id}`;
			if (!isPluginId(id)) {
				add({
					code: "invalid-id",
					path,
					message: `"${id}" is not a plugin id`,
				});
			} else if (id === manifest.id) {
				add({
					code: "invalid-id",
					path,
					message: "a plugin cannot depend on itself",
				});
			}
			if (!isValidRange(range)) {
				add({
					code: "invalid-range",
					path,
					message: `"${String(range)}" is not a version range`,
				});
			}
			if (seenDependencies.has(id)) {
				add({
					code: "duplicate",
					path,
					message: `${id} is listed under more than one dependency kind`,
				});
			}
			seenDependencies.add(id);
		}
	}

	const seenPermissions = new Set<string>();
	manifest.permissions?.forEach((permission, index) => {
		const path = `permissions[${index}]`;
		const prefix = `${manifest.id}.`;
		if (
			!permission.id.startsWith(prefix) ||
			!PERMISSION_TAIL.test(permission.id.slice(prefix.length))
		) {
			add({
				code: "invalid-permission",
				path: `${path}.id`,
				message: `"${permission.id}" is outside the namespace of ${manifest.id}: use ${prefix}<action>`,
			});
		}
		if (permission.rule && !ruleFitsScope(permission.rule, permission.scope)) {
			add({
				code: "invalid-permission",
				path: `${path}.rule`,
				message: `this rule does not fit the ${permission.scope} scope`,
			});
		}
		if (seenPermissions.has(permission.id)) {
			add({
				code: "duplicate",
				path: `${path}.id`,
				message: `"${permission.id}" is declared twice`,
			});
		}
		seenPermissions.add(permission.id);
	});

	const seenPoints = new Set<string>();
	manifest.hookPoints?.forEach((point, index) => {
		const path = `hookPoints[${index}].name`;
		if (!HOOK_POINT_NAME.test(point.name)) {
			add({
				code: "invalid-hook-point",
				path,
				message: `"${point.name}" is not a hook point name: lowercase letters, digits, dots and hyphens`,
			});
		}
		if (seenPoints.has(point.name)) {
			add({
				code: "duplicate",
				path,
				message: `"${point.name}" is declared twice`,
			});
		}
		seenPoints.add(point.name);
	});

	const seenRuleActions = new Set<string>();
	manifest.ruleActions?.forEach((action, index) => {
		const path = `ruleActions[${index}]`;
		const prefix = `${manifest.id}/`;
		if (
			!action.id.startsWith(prefix) ||
			!RULE_ACTION_TAIL.test(action.id.slice(prefix.length))
		) {
			add({
				code: "invalid-rule-action",
				path: `${path}.id`,
				message: `"${action.id}" is outside the namespace of ${manifest.id}: use ${prefix}<name>`,
			});
		}
		if (!isMessage(action.label)) {
			add({
				code: "invalid-field",
				path: `${path}.label`,
				message: "must be a message reference such as m.title",
			});
		}
		if (!isSchema(action.config)) {
			add({
				code: "invalid-field",
				path: `${path}.config`,
				message: "must be a Valibot schema",
			});
		}
		if (seenRuleActions.has(action.id)) {
			add({
				code: "duplicate",
				path: `${path}.id`,
				message: `"${action.id}" is declared twice`,
			});
		}
		seenRuleActions.add(action.id);
	});

	const outbound: string[] = [];
	for (const [name, variable] of Object.entries(manifest.env ?? {})) {
		const path = `env.${name}`;
		if (!ENV_NAME.test(name) || name.endsWith("_FILE")) {
			add({
				code: "invalid-env",
				path,
				message: `"${name}" is not a variable name: upper case letters, digits and underscores, not ending in _FILE`,
			});
		}
		if (!ENV_KINDS.includes(variable.kind)) {
			add({
				code: "invalid-env",
				path: `${path}.kind`,
				message: `"${String(variable.kind)}" is not a kind: use text or outbound`,
			});
		}
		if (variable.secret !== undefined && typeof variable.secret !== "boolean") {
			add({
				code: "invalid-env",
				path: `${path}.secret`,
				message: "must be true or false",
			});
		}
		if (variable.secret && variable.kind !== "text") {
			add({
				code: "invalid-env",
				path: `${path}.secret`,
				message: "only a text variable can be a secret",
			});
		}
		if (variable.kind === "outbound") outbound.push(name);
	}
	if (outbound.length > 1) {
		add({
			code: "invalid-env",
			path: "env",
			message: `declares ${outbound.length} outbound allow-lists (${outbound.join(", ")}); a plugin has at most one`,
		});
	}

	return issues;
}

/** Throws a `ManifestValidationError` listing every problem of an invalid manifest. */
export function validateManifest<M extends PluginManifest>(manifest: M): M {
	const issues = manifestIssues(manifest);
	if (issues.length > 0) {
		throw new ManifestValidationError(String(manifest.id), issues);
	}
	return manifest;
}

export type { ObjectEntries, ObjectSchema };
