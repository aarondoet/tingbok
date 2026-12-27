/*
 * The manifest: pure data that describes a plugin to the build, the server and the browser.
 */
import type { GenericSchema, ObjectEntries, ObjectSchema } from "valibot";
import type { I18nKey } from "../i18n/types.ts";
import type { SyntaxContribution } from "../syntax/types.ts";
import type { PluginEnvSchemas, SettingsSchemas } from "./context.ts";
import { type ManifestIssue, ManifestValidationError } from "./errors.ts";
import type { DatasetAccess } from "./datasets.ts";
import type { HookPointDef } from "./hooks.ts";
import { isPluginId, type PluginId } from "./id.ts";
import { isOutboundAllowList } from "../outbound/allow-list.ts";
import { type PermissionDef, ruleFitsScope } from "./permissions.ts";
import {
	PROTOCOL_ACCESS_RIGHTS,
	type ProtocolAccessRight,
} from "./protocol-writes.ts";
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

/** A slot or a replaceable component that a plugin offers to others. */
export interface SurfaceDef {
	/**
	 * The name inside the plugin; others use `<ns>:<name>/<name>`. A slot is written like a hook point
	 * (`entry.actions`), a component like a component (`EntryRow`).
	 */
	name: string;
	description?: I18nKey;
	/**
	 * Marks it deprecated in this release, before it is removed or changed (from 1.0 on). Recorded in the API
	 * snapshot outside `api`, so marking it needs no version bump.
	 */
	deprecated?: boolean;
}

export interface PluginManifest<
	S extends SettingsSchemas = SettingsSchemas,
	Env extends PluginEnvSchemas = PluginEnvSchemas,
	Secrets extends PluginEnvSchemas = PluginEnvSchemas,
> {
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
	/** Slots on this plugin's pages and cards that others add components to (see `PluginSlots`). */
	slots?: SurfaceDef[];
	/** Components of this plugin that others may replace (see `PluginComponents`). */
	components?: SurfaceDef[];
	/**
	 * Rule actions this plugin runs for a meeting type's rules. The editor lists them and builds each action's
	 * config form from its schema; the host hands the run to the plugin through the `rule.action` hook.
	 */
	ruleActions?: RuleActionDef[];
	/**
	 * What this plugin notices about a protocol, for a meeting type's rules to start on. The editor lists them
	 * beside core's own, with the fields of each one's config; the plugin reports each occasion with
	 * `ctx.rules.fire`.
	 */
	ruleTriggers?: RuleTriggerDef[];
	settings?: S;
	/** Front-matter keys this plugin owns. */
	frontmatter?: Record<string, GenericSchema>;
	/**
	 * What the plugin adds to the document format. A plugin with more than one block type lists one
	 * contribution for each; read them with `syntaxContributions`.
	 */
	syntax?: SyntaxContribution | readonly SyntaxContribution[];
	/**
	 * What the plugin may do with the datasets of core and of the other plugins through `ctx.datasets`: `read`
	 * them, or read and `purge` them. Without it the plugin can only register its own. Admins see it.
	 */
	datasetAccess?: DatasetAccess;
	/**
	 * What the plugin changes about protocols at system level (`ctx.protocols`): in hooks, jobs, events and
	 * `asSystem`. Without it such a write is refused. What it does for a user needs no declaration, because the user's
	 * rights decide. Admins see it.
	 */
	protocolAccess?: readonly ProtocolAccessRight[];
	/** Localized markdown pages for `/docs`. */
	docs?: { dir: string };
	/**
	 * Environment variables the plugin reads, by name: each with the Valibot schema of its value. The host reads the
	 * value as text (trimmed, or undefined when unset or empty), runs the schema at startup, and gives the parsed
	 * output to the plugin as `ctx.env`. A schema that accepts `undefined` makes the variable optional.
	 */
	env?: Env;
	/**
	 * Confidential variables, by name, checked like `env`. Each may be given as the variable, as a file named in
	 * `NAME_FILE`, or as a mounted secret in the secrets directory, as the host's own secrets are.
	 */
	secrets?: Secrets;
}

/** A variable name: upper case letters, digits and underscores. */
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;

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
	/**
	 * The name of the plugin's action that shows what the rule action would do for a protocol, declared with
	 * `rulePreview`. The rule editor then has a button for it.
	 */
	preview?: string;
	/** The name of the plugin's action that tries it out on whoever asks, declared the same way. */
	test?: string;
}

/** A rule trigger a plugin offers: its id, its label and the schema of the config a rule stores with it. */
export interface RuleTriggerDef {
	/** `<pluginId>/<name>`, in the plugin's own namespace. */
	id: string;
	/** A reference to one of the plugin's own messages, shown in the rule editor: "The quorum is reached". */
	label: I18nKey;
	/** The Valibot schema of what a rule may choose about it; `v.strictObject({})` for nothing. */
	config: GenericSchema;
}

const DEPENDENCY_KINDS = ["required", "optional", "recommended"] as const;
const RULE_PART_TAIL = /^[a-z0-9][a-z0-9-]*$/;
const PERMISSION_TAIL = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)*$/;
const HOOK_POINT_NAME = /^[a-z0-9][a-z0-9.-]*$/;
const COMPONENT_NAME = /^[A-Z][A-Za-z0-9]*$/;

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

	const access: unknown = manifest.datasetAccess;
	if (access !== undefined && access !== "read" && access !== "purge") {
		add({
			code: "invalid-field",
			path: "datasetAccess",
			message: `"${String(access)}" is not a dataset access: use read or purge`,
		});
	}

	const rights: unknown = manifest.protocolAccess ?? [];
	if (!Array.isArray(rights)) {
		add({
			code: "invalid-field",
			path: "protocolAccess",
			message: `must be a list of ${PROTOCOL_ACCESS_RIGHTS.join(", ")}`,
		});
	} else {
		for (const right of rights as unknown[]) {
			if (PROTOCOL_ACCESS_RIGHTS.includes(right as ProtocolAccessRight)) {
				continue;
			}
			add({
				code: "invalid-field",
				path: "protocolAccess",
				message: `"${String(right)}" is not a protocol access: use ${PROTOCOL_ACCESS_RIGHTS.join(", ")}`,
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

	const names = (
		field: "hookPoints" | "slots" | "components",
		pattern: RegExp,
		code: ManifestIssue["code"],
		rule: string,
	) => {
		const seen = new Set<string>();
		manifest[field]?.forEach(({ name }, index) => {
			const path = `${field}[${index}].name`;
			if (!pattern.test(name)) {
				add({ code, path, message: `"${name}" is not ${rule}` });
			}
			if (seen.has(name)) {
				add({
					code: "duplicate",
					path,
					message: `"${name}" is declared twice`,
				});
			}
			seen.add(name);
		});
	};
	names(
		"hookPoints",
		HOOK_POINT_NAME,
		"invalid-hook-point",
		"a hook point name: lowercase letters, digits, dots and hyphens",
	);
	names(
		"slots",
		HOOK_POINT_NAME,
		"invalid-slot",
		"a slot name: lowercase letters, digits, dots and hyphens",
	);
	names(
		"components",
		COMPONENT_NAME,
		"invalid-component",
		"a component name: letters and digits, starting with a capital",
	);

	const ruleParts = (
		field: "ruleActions" | "ruleTriggers",
		code: ManifestIssue["code"],
	) => {
		const seen = new Set<string>();
		manifest[field]?.forEach((part, index) => {
			const path = `${field}[${index}]`;
			const prefix = `${manifest.id}/`;
			if (
				!part.id.startsWith(prefix) ||
				!RULE_PART_TAIL.test(part.id.slice(prefix.length))
			) {
				add({
					code,
					path: `${path}.id`,
					message: `"${part.id}" is outside the namespace of ${manifest.id}: use ${prefix}<name>`,
				});
			}
			if (!isMessage(part.label)) {
				add({
					code: "invalid-field",
					path: `${path}.label`,
					message: "must be a message reference such as m.title",
				});
			}
			if (!isSchema(part.config)) {
				add({
					code: "invalid-field",
					path: `${path}.config`,
					message: "must be a Valibot schema",
				});
			}
			for (const key of ["preview", "test"] as const) {
				const action = (part as RuleActionDef)[key];
				if (
					action !== undefined &&
					(typeof action !== "string" || action === "")
				) {
					add({
						code: "invalid-field",
						path: `${path}.${key}`,
						message: "must be the name of one of the plugin's actions",
					});
				}
			}
			if (seen.has(part.id)) {
				add({
					code: "duplicate",
					path: `${path}.id`,
					message: `"${part.id}" is declared twice`,
				});
			}
			seen.add(part.id);
		});
	};
	ruleParts("ruleActions", "invalid-rule-action");
	ruleParts("ruleTriggers", "invalid-rule-trigger");

	const seenEnv = new Set<string>();
	const outbound: string[] = [];
	for (const [group, variables] of [
		["env", manifest.env],
		["secrets", manifest.secrets],
	] as const) {
		for (const [name, schema] of Object.entries(variables ?? {})) {
			const path = `${group}.${name}`;
			if (!ENV_NAME.test(name) || name.endsWith("_FILE")) {
				add({
					code: "invalid-env",
					path,
					message: `"${name}" is not a variable name: upper case letters, digits and underscores, not ending in _FILE`,
				});
			}
			if (!isSchema(schema)) {
				add({
					code: "invalid-env",
					path,
					message: "must be a Valibot schema",
				});
			} else if (isOutboundAllowList(schema)) {
				outbound.push(name);
			}
			if (seenEnv.has(name)) {
				add({
					code: "duplicate",
					path,
					message: `"${name}" is declared twice`,
				});
			}
			seenEnv.add(name);
		}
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
