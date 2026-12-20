/*
 * The syntax registry of the enabled plugins in the browser. The editors parse, lint and draw blocks with
 * it, so it has the registrations the server has: the enabled plugins (the root layout reports their ids),
 * built from the bundled manifests. The page reloads when enablement changes (the epoch), so the registry
 * built here matches the instance it was loaded from.
 */
import { getContext } from "svelte";
import { manifests } from "virtual:plugins/manifests";
import {
	createSyntaxRegistry,
	type SyntaxRegistry,
} from "#lib/syntax/registry.ts";
import type { PluginClaim } from "#lib/syntax/frontmatter.ts";
import { frontMatterClaimsOf } from "../front-matter-claims.ts";
import { registrationsOf } from "../registrations.ts";

/** The context key the root layout provides the registry under. */
export const SYNTAX_CONTEXT = Symbol("tingbok.syntax-registry");

let cached: { key: string; registry: SyntaxRegistry } | undefined;

/** The registry of the enabled plugins `ids` (dependency order). The same ids give the same object. */
export function clientSyntaxRegistry(ids: readonly string[]): SyntaxRegistry {
	const key = ids.join("|");
	if (cached?.key === key) return cached.registry;
	const registry = createSyntaxRegistry(registrationsOf(ids, manifests));
	cached = { key, registry };
	return registry;
}

/**
 * The registry the root layout provides, for the component that parses. There is no fallback: a page
 * outside the layout must not parse with a guessed registry.
 */
export function syntaxRegistry(): SyntaxRegistry {
	const registry = getContext<SyntaxRegistry | undefined>(SYNTAX_CONTEXT);
	if (registry === undefined) {
		throw new Error("The syntax registry is not provided by the root layout");
	}
	return registry;
}

/** The context key the root layout provides the front-matter claims under. */
export const CLAIMS_CONTEXT = Symbol("tingbok.front-matter-claims");

/** The front-matter claims of the enabled plugins `ids`, from the bundled manifests. */
export function clientFrontMatterClaims(ids: readonly string[]): PluginClaim[] {
	return frontMatterClaimsOf(ids, manifests);
}

/** The claims the root layout provides: the keys the enabled plugins own, which the lint must not call unused. */
export function frontMatterClaims(): readonly PluginClaim[] {
	return getContext<readonly PluginClaim[] | undefined>(CLAIMS_CONTEXT) ?? [];
}
