/*
 * The syntax registry of the enabled plugins in the browser. The editors parse, lint and draw blocks with
 * it, so it has the registrations the server has: the enabled plugins (the root layout reports their ids),
 * built from the bundled manifests. The page reloads when enablement changes (the epoch), so the registry
 * built here matches the instance it was loaded from.
 *
 * It brings the manifests with their schemas and the parser, so only the code of the editors may import it.
 */
import { getContext } from "svelte";
import { manifests } from "virtual:plugins/manifests";
import {
	createSyntaxRegistry,
	type SyntaxRegistry,
} from "#lib/syntax/registry.ts";
import type { PluginClaim } from "#lib/syntax/frontmatter.ts";
import { frontMatterClaimsOf } from "../front-matter-claims.ts";
import { PLUGINS_CONTEXT } from "./active.ts";
import { registrationsOf } from "../registrations.ts";

let cached: { key: string; registry: SyntaxRegistry } | undefined;

/** The registry of the enabled plugins `ids` (dependency order). The same ids give the same object. */
export function clientSyntaxRegistry(ids: readonly string[]): SyntaxRegistry {
	const key = ids.join("|");
	if (cached?.key === key) return cached.registry;
	const registry = createSyntaxRegistry(registrationsOf(ids, manifests));
	cached = { key, registry };
	return registry;
}

/** The front-matter claims of the enabled plugins `ids`, from the bundled manifests. */
export function clientFrontMatterClaims(ids: readonly string[]): PluginClaim[] {
	return frontMatterClaimsOf(ids, manifests);
}

/**
 * The enabled plugins, as the root layout provides them. There is no fallback: a page outside the layout
 * must not parse with a guessed registry.
 */
function activePlugins(): readonly string[] {
	const ids = getContext<readonly string[] | undefined>(PLUGINS_CONTEXT);
	if (ids === undefined) {
		throw new Error("The root layout does not provide the enabled plugins");
	}
	return ids;
}

/** The registry of the page's enabled plugins, for the component that parses. */
export function syntaxRegistry(): SyntaxRegistry {
	return clientSyntaxRegistry(activePlugins());
}

/** The claims of the page's enabled plugins: the keys they own, which the lint must not call unused. */
export function frontMatterClaims(): readonly PluginClaim[] {
	return clientFrontMatterClaims(activePlugins());
}
