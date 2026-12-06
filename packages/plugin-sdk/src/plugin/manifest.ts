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
	settings?: S;
	/** Front-matter keys this plugin owns. */
	frontmatter?: Record<string, GenericSchema>;
	syntax?: SyntaxContribution;
	/** Localized markdown pages for `/docs`. */
	docs?: { dir: string };
}

const DEPENDENCY_KINDS = ["required", "optional", "recommended"] as const;
const PERMISSION_TAIL = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)*$/;
const HOOK_POINT_NAME = /^[a-z0-9][a-z0-9.-]*$/;

function isMessage(value: unknown): value is I18nKey {
	return (
		typeof value === "function" &&
		typeof (value as { key?: unknown }).key === "string"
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
