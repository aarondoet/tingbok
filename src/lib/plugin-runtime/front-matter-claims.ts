/*
 * The front-matter keys of the plugins that run, as the front-matter schema takes them: one claim per
 * plugin that declares keys in its manifest, in the order of `ids` (dependencies first). Pure, like
 * `registrations.ts`: the server gives its bundled entries, the browser its manifests, so both compile
 * the same schema from the same plugins.
 */
import type { PluginManifest } from "@tingbok/plugin-sdk";
import type { PluginClaim } from "#lib/syntax/frontmatter.ts";

/** A bundled plugin as the lookup reads it: its ID and its manifest. */
export type ClaimEntry = {
	readonly id: string;
	readonly manifest: Pick<PluginManifest, "frontmatter">;
};

/** The claims of the running plugins `ids` that declare front-matter keys. */
export function frontMatterClaimsOf(
	ids: readonly string[],
	entries: readonly ClaimEntry[],
): PluginClaim[] {
	return ids.flatMap((id) => {
		const keys = entries.find((entry) => entry.id === id)?.manifest.frontmatter;
		return keys === undefined || Object.keys(keys).length === 0
			? []
			: [{ pluginId: id, keys }];
	});
}
