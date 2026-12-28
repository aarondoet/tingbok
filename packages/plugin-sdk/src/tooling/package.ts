/*
 * A plugin folder's package.json names the plugin and its entry files in the `tingbokPlugin`
 * field. Read statically, so the build knows the id before it evaluates the manifest.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isPluginId, type PluginId } from "../plugin/id.ts";
import { parseBinaries, type PluginBinaries } from "./binaries.ts";

/** Conventional folder names inside a plugin folder. */
export const PLUGIN_FOLDERS = {
	messages: "messages",
	translations: "translations",
	migrations: "drizzle",
} as const;

export type PluginPackage = {
	/** The plugin folder (a workspace folder or an npm package's root). */
	dir: string;
	/** The plugin id; the manifest's `id` must be the same. */
	id: PluginId;
	/** The manifest module, absolute. */
	manifest: string;
	/** The server entry, absolute, when the plugin has one. */
	server?: string;
	/** The client entry, absolute, when the plugin has one. */
	client?: string;
	/** The programs the plugin needs at run time, when it names any. */
	binaries?: PluginBinaries;
};

function entryPath(
	dir: string,
	name: string,
	value: unknown,
	required: boolean,
): string | undefined {
	if (value === undefined) {
		if (required) throw new Error(`${dir}: tingbokPlugin.${name} is missing`);
		return undefined;
	}
	if (typeof value !== "string" || value === "") {
		throw new Error(`${dir}: tingbokPlugin.${name} must be a file path`);
	}
	const path = join(dir, value);
	if (!existsSync(path)) {
		throw new Error(
			`${dir}: tingbokPlugin.${name} names ${value}, which does not exist`,
		);
	}
	return path;
}

/** Reads the `tingbokPlugin` field of the plugin folder `dir`; throws when it is missing or invalid. */
export function readPluginPackage(dir: string): PluginPackage {
	const file = join(dir, "package.json");
	let json: unknown;
	try {
		json = JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		throw new Error(
			`${file} is not readable JSON: ${(error as Error).message}`,
			{
				cause: error,
			},
		);
	}
	const field =
		typeof json === "object" && json !== null
			? (json as { tingbokPlugin?: unknown }).tingbokPlugin
			: undefined;
	if (typeof field !== "object" || field === null) {
		throw new Error(`${file} has no tingbokPlugin field`);
	}
	const { id, manifest, server, client, binaries } = field as Record<
		string,
		unknown
	>;
	if (!isPluginId(id)) {
		throw new Error(
			`${file}: tingbokPlugin.id "${String(id)}" is not a plugin id`,
		);
	}
	return {
		dir,
		id,
		manifest: entryPath(dir, "manifest", manifest, true)!,
		server: entryPath(dir, "server", server, false),
		client: entryPath(dir, "client", client, false),
		...(binaries !== undefined && { binaries: parseBinaries(binaries, file) }),
	};
}
