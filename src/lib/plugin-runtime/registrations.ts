/*
 * The syntax registrations of the plugins that run, dependencies first. Pure: the caller gives the bundled
 * entries, so the server (with its identity handlers) and the browser (with its manifests) build the same
 * registry from the same plugins. The server's registry is in `syntax.ts`; the browser's in `client/syntax.ts`.
 */
import {
	type IdentityAssign,
	type IdentityRequest,
	type PluginManifest,
	syntaxContributions,
} from "@tingbok/plugin-sdk";
import type { Registration } from "#lib/syntax/registry.ts";

/** A bundled plugin as the lookup reads it: its ID and its manifest. */
export type SyntaxEntry = {
	readonly id: string;
	readonly manifest: PluginManifest;
};

/**
 * The registrations of every running plugin that contributes syntax, in dependency order. An identity
 * whose server part the plugin registered answers through that handler; the manifest's `assign` is the fallback.
 */
export function registrationsOf(
	ids: readonly string[],
	entries: readonly SyntaxEntry[],
	serverAssign: (id: string) => IdentityAssign | undefined = () => undefined,
): Registration[] {
	return ids.flatMap((id) => {
		const manifest = entries.find((entry) => entry.id === id)?.manifest;
		if (manifest === undefined) return [];
		return syntaxContributions(manifest).map((contribution) => {
			const identity = contribution.identity;
			if (identity === undefined) return { pluginId: id, contribution };
			// Looked up at each call: a handler registered after the registry was built still answers.
			const withServer = {
				...identity,
				assign: (request: IdentityRequest) =>
					(serverAssign(id) ?? identity.assign)(request),
			};
			return {
				pluginId: id,
				contribution: { ...contribution, identity: withServer },
			};
		});
	});
}
