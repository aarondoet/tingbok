import type { LintRuleDef, PluginDiagnostic } from "@tingbok/plugin-sdk";
import { NOTE_LANG } from "./block.ts";

const PLUGIN = "example:surface";
const RULE = "example:surface/renamed-author";

/** What the server gives the lint: the new name of everybody who changed theirs. */
export interface SurfaceLintData {
	renamed: Record<string, string>;
}

/** A note of the parsed text, as far as the rule reads it. */
interface NoteNode {
	type: string;
	lang?: string;
	position: {
		start: { line: number; offset: number };
		end: { line: number; offset: number };
	};
	frontMatter: { data: { by?: string } };
}

/** The notes of a tree. */
const notesIn = (tree: { children: unknown[] }) =>
	(tree.children as NoteNode[]).filter(
		(node) => node.type === "block" && node.lang === NOTE_LANG,
	);

/** Reports a note signed with a former name, and offers the new one. */
export const renamedAuthor: LintRuleDef = {
	id: RULE,
	level: "warn",
	check: (tree, { data }) =>
		notesIn(tree).flatMap((node): PluginDiagnostic[] => {
			const name = data[PLUGIN]?.renamed[node.frontMatter.data.by ?? ""];
			if (name === undefined) return [];
			const { start, end } = node.position;
			return [
				{
					ruleId: RULE,
					anchor: {
						startLine: start.line,
						endLine: end.line,
						offsets: { start: start.offset, end: end.offset },
					},
					message: {
						key: "plugin_example_surface_renamed_author",
						inputs: { name },
					},
				},
			];
		}),
	quickFixes: ({ anchor }, _tree, { data }) => [
		{
			id: "rename",
			label: { key: "plugin_example_surface_use_new_name", inputs: {} },
			apply(tree) {
				const note = notesIn(tree).find(
					(node) => node.position.start.offset === anchor.offsets.start,
				)!;
				const { data: fields } = note.frontMatter;
				fields.by = data[PLUGIN]!.renamed[fields.by!]!;
			},
		},
	],
};
