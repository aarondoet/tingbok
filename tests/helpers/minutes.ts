/*
 * The built-in plugins that find motions and todos in a text, and protocols whose text they read as the app does.
 * Tests of official plugins take them from here, because a plugin's files may not import the host's code.
 */
import {
	type PluginId,
	type PluginManifest,
	syntaxContributions,
	type SyntaxRoot,
} from "@tingbok/plugin-sdk";
import type {
	TestHost,
	TestPlugin,
	TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { indexableTree } from "../../src/lib/server/indexer/project.ts";
import { redactInternal } from "../../src/lib/syntax/access.ts";
import { parse } from "../../src/lib/syntax/parse.ts";
import { createSyntaxRegistry } from "../../src/lib/syntax/registry.ts";
import motionsManifest from "../../src/plugins/builtin/motions/manifest.ts";
import motionsServer from "../../src/plugins/builtin/motions/server.ts";
import peopleManifest from "../../src/plugins/builtin/people/manifest.ts";
import peopleServer from "../../src/plugins/builtin/people/server.ts";
import todosManifest from "../../src/plugins/builtin/todos/manifest.ts";
import todosServer from "../../src/plugins/builtin/todos/server.ts";

const migrationsOf = (name: string) =>
	fileURLToPath(
		new URL(`../../src/plugins/builtin/${name}/drizzle`, import.meta.url),
	);

export const minutesPlugins: TestPlugin[] = [
	{
		manifest: peopleManifest,
		server: peopleServer as never,
		migrations: migrationsOf("people"),
	},
	{
		manifest: motionsManifest,
		server: motionsServer as never,
		migrations: migrationsOf("motions"),
	},
	{
		manifest: todosManifest,
		server: todosServer as never,
		migrations: migrationsOf("todos"),
	},
];

const registryOf = (manifests: readonly PluginManifest[]) =>
	createSyntaxRegistry(
		manifests.flatMap((manifest) =>
			syntaxContributions(manifest).map((contribution) => ({
				pluginId: manifest.id,
				contribution,
			})),
		),
	);
const builtin = registryOf([motionsManifest, todosManifest]);

/** Gives a protocol its text, as the editors would. `manifest` is of a plugin whose own blocks may stand in it. */
export function writeText(
	protocol: TestProtocol,
	source: string,
	manifest?: PluginManifest,
): void {
	const registry =
		manifest === undefined
			? builtin
			: registryOf([motionsManifest, todosManifest, manifest]);
	protocol.internalText = source;
	protocol.publicText = redactInternal(source);
	protocol.tree = indexableTree(
		parse(source, registry.parseOptions),
		registry,
	) as SyntaxRoot;
}

/** Compiles a protocol, so that the plugins take over its motions and todos, and delivers what they report. */
export async function compile(
	host: TestHost,
	{ id, typeId }: TestProtocol,
): Promise<void> {
	await host
		.db("builtin:todos" as PluginId)
		.transaction((tx) =>
			host.hooks.run(
				"protocol.compiled",
				{ protocolId: id, typeId } as never,
				{ tx } as never,
			),
		);
	// The first run takes over the text, the second one delivers what the plugins report about it.
	await host.deliverEvents();
	await host.deliverEvents();
}

/** The next number of a motion (`M`) or a todo (`T`). */
export const issueNumber = async (
	host: TestHost,
	namespace: "M" | "T",
	protocolId: string,
): Promise<string> =>
	(await host.identityAssign(
		(namespace === "M" ? "builtin:motions" : "builtin:todos") as PluginId,
	)!({ namespace, protocolId } as never))!;
