/*
 * Finds the slots and replaceable components a plugin declares but never renders, from its sources. Node-only.
 * It reads the markup only: whether a component that renders one is ever shown is for the plugin's tests.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PluginManifest } from "../plugin/manifest.ts";

const NOT_SOURCES = /(^|[\\/])(node_modules|dist)[\\/]/;

/** The markup of the Svelte components under a folder. */
function markupOf(folder: string): string {
	return readdirSync(folder, { recursive: true, encoding: "utf8" })
		.filter((file) => file.endsWith(".svelte") && !NOT_SOURCES.test(file))
		.map((file) => readFileSync(join(folder, file), "utf8"))
		.join("\n");
}

/** The names that a component is rendered with, as `<tag … attribute="name">`. */
export function renderedNames(
	markup: string,
	tag: string,
	attribute: string,
): Set<string> {
	// Up to the attribute, but not into the next tag.
	const use = new RegExp(
		`<${tag}\\b(?:(?!<\\w)[^])*?\\s${attribute}="([^"]+)"`,
		"g",
	);
	return new Set([...markup.matchAll(use)].map(([, name]) => name!));
}

/** The declared slots and components that the sources under `folder` never render, such as `slot entry.actions`. */
export function unrenderedParts(
	manifest: Pick<PluginManifest, "id" | "slots" | "components">,
	folder: string,
): string[] {
	const { id, slots = [], components = [] } = manifest;
	if (slots.length + components.length === 0) return [];
	const markup = markupOf(folder);
	const missing = (
		kind: string,
		declared: readonly { name: string }[],
		rendered: Set<string>,
	) =>
		declared
			.filter(({ name }) => !rendered.has(`${id}/${name}`))
			.map(({ name }) => `${kind} ${name}`);
	return [
		...missing("slot", slots, renderedNames(markup, "Slot", "name")),
		...missing(
			"component",
			components,
			renderedNames(markup, "Replaceable", "key"),
		),
	];
}
