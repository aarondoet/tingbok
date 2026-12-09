/*
 * Diagnostics: what lint reports and how a rule ID is read. The shape of a diagnostic is the
 * contract's (`@tingbok/plugin-sdk`), re-exported here for the document format engine.
 *
 * A rule ID is `core/<name>` for a core rule, or `<pluginId>/<name>` for a plugin rule, and a
 * plugin rule declared `instances: "dynamic"` may add `:<instance>`. The instance separator is the
 * first `:` after the `/`, because plugin IDs contain a colon themselves (`builtin:attendance`).
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import { PLUGIN_ID_PATTERN } from "@tingbok/plugin-sdk";
import type { Diagnostic, DiagnosticLevel } from "@tingbok/plugin-sdk";

export type {
	Diagnostic,
	DiagnosticLevel,
	PluginDiagnostic,
} from "@tingbok/plugin-sdk";

/** The four levels, from the least to the most severe. */
export const DIAGNOSTIC_LEVELS: readonly DiagnosticLevel[] = [
	"info",
	"warn",
	"error",
	"critical",
];

/** A rule's part after its namespace, in kebab case. */
const RULE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** An instance part: lowercase letters, digits and hyphens, at most 64 characters. */
const INSTANCE = /^[a-z0-9][a-z0-9-]*$/;
const INSTANCE_MAX_LENGTH = 64;

/** The namespace of core's rules. */
export const CORE_NAMESPACE = "core";

/** A rule ID read apart. `base` is `<namespace>/<name>`, the part that the registry knows. */
export interface RuleId {
	readonly namespace: string;
	readonly name: string;
	readonly instance?: string;
	readonly base: string;
}

/**
 * Reads a rule ID, or returns `undefined` when it does not follow the grammar. Core rules carry no
 * instance part. Fails closed: nothing is guessed from an ID that does not parse.
 */
export function parseRuleId(text: string): RuleId | undefined {
	const slash = text.indexOf("/");
	if (slash <= 0) {
		return undefined;
	}
	const namespace = text.slice(0, slash);
	if (namespace !== CORE_NAMESPACE && !PLUGIN_ID_PATTERN.test(namespace)) {
		return undefined;
	}
	const rest = text.slice(slash + 1);
	const colon = rest.indexOf(":");
	const name = colon === -1 ? rest : rest.slice(0, colon);
	if (!RULE_NAME.test(name)) {
		return undefined;
	}
	const base = `${namespace}/${name}`;
	if (colon === -1) {
		return { namespace, name, base };
	}
	const instance = rest.slice(colon + 1);
	const valid =
		namespace !== CORE_NAMESPACE &&
		instance.length <= INSTANCE_MAX_LENGTH &&
		INSTANCE.test(instance);
	return valid ? { namespace, name, instance, base } : undefined;
}

/**
 * Whether a diagnostic blocks publishing (§4.17): every `critical` one, and every `error` that no
 * suppression takes effect on. `info` and `warn` never block. The level alone is `blocksPublishing`.
 */
export function blocksPublish(
	diagnostic: Pick<Diagnostic, "level" | "suppression">,
): boolean {
	return (
		diagnostic.level === "critical" ||
		(diagnostic.level === "error" && diagnostic.suppression === undefined)
	);
}

/** Whether a diagnostic of this level blocks publishing, unless it is suppressed (`error` only). */
export function blocksPublishing(level: DiagnosticLevel): boolean {
	return level === "error" || level === "critical";
}

/** Whether a diagnostic of this level may be suppressed. Only `critical` may not. */
export function isSuppressible(level: DiagnosticLevel): boolean {
	return level !== "critical";
}
