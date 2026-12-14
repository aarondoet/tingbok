/*
 * The `attendees` list of a parsed protocol, read from its leading YAML node. Pure and isomorphic: the
 * lint rules run in the browser too, so this module must not pull in the database layer.
 */
import type { SyntaxRoot } from "@tingbok/plugin-sdk";
import { parse as parseYaml } from "yaml";

/** The `attendees` list of a parsed protocol: the leading YAML node's list, or none. */
export function attendeesOf(tree: SyntaxRoot): unknown[] {
	const first = tree.children[0] as
		{ type?: string; value?: unknown } | undefined;
	if (first?.type !== "yaml" || typeof first.value !== "string") return [];
	let data: unknown;
	try {
		data = parseYaml(first.value);
	} catch {
		return [];
	}
	const list = (data as { attendees?: unknown } | null)?.attendees;
	return Array.isArray(list) ? list : [];
}
