/*
 * The transforms of the plugins (`SyntaxContribution.transforms`): passes over a parsed protocol that
 * prepare it for a reader, such as a total that a block shows. They run on a copy, for the display (the
 * preview, the read-only pages, the PDF) and for the plugins' `index` handlers. The text is never written
 * back from a tree a transform has seen.
 *
 * A transform changes what the top-level nodes hold. Which top-level nodes there are stays the text's
 * matter: the preview's folding and the editors line up with them. The passes of a plugin that fail or
 * break that rule are left out and reported, and the others still run.
 *
 * Pure apart from `report`.
 */
import type { Context, SyntaxNode, SyntaxRoot } from "@tingbok/plugin-sdk";
import type { SyntaxRegistry } from "./registry.ts";

/** Told about a plugin's syntax code that failed; the text is shown without what it adds. */
export type ReportSyntaxFailure = (plugin: string, error: unknown) => void;

export const logSyntaxFailure: ReportSyntaxFailure = (plugin, error) => {
	console.error(`The syntax contribution of ${plugin} failed:`, error);
};

/** A copy of plain objects and lists; other values (such as a Temporal date) are immutable and shared. */
function copyOf<T>(value: T): T {
	if (Array.isArray(value)) return value.map(copyOf) as T;
	if (
		typeof value !== "object" ||
		value === null ||
		Object.getPrototypeOf(value) !== Object.prototype
	) {
		return value;
	}
	return Object.fromEntries(
		Object.entries(value).map(([key, entry]) => [key, copyOf(entry)]),
	) as T;
}

/** What identifies the top-level nodes of a tree: their types and where they start in the text. */
function outlineOf(nodes: readonly SyntaxNode[]): string {
	return nodes
		.map((node) => {
			const position = node.position as
				{ start?: { offset?: number } } | undefined;
			return `${node.type}@${position?.start?.offset}`;
		})
		.join(" ");
}

/** The tree with every plugin's transforms applied, in registration order. The given tree is not changed. */
export function transformed(
	tree: SyntaxRoot,
	registry: Pick<SyntaxRegistry, "registrations">,
	context: Context,
	report: ReportSyntaxFailure = logSyntaxFailure,
): SyntaxRoot {
	let current = tree;
	for (const { pluginId, contribution } of registry.registrations) {
		const { transforms = [] } = contribution;
		if (transforms.length === 0) continue;
		const next = copyOf(current);
		try {
			for (const transform of transforms) transform(next, { ...context });
			if (outlineOf(next.children) !== outlineOf(current.children)) {
				throw new Error(
					"a transform must not add, remove, move or retype top-level nodes",
				);
			}
			current = next;
		} catch (error) {
			report(pluginId, error);
		}
	}
	return current;
}
