import { definePlugin, perLanguage, referenceLink } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { NOTE_LANG, NOTE_TAKEN } from "./block.ts";
import { m } from "./i18n.gen.js";
import { renamedAuthor } from "./lint.ts";

/** A greeting in every language somebody wrote one in. */
export const greetingSettings = v.object({
	greetings: v.pipe(
		v.optional(perLanguage(v.string()), {}),
		v.title("greetings"),
	),
});

/** Uses each extension point of the SDK once, in the smallest way that shows it works. */
export default definePlugin({
	id: "example:surface",
	version: "0.1.0",
	apiVersion: "^1.0.0",
	title: m.title,
	description: m.description,
	dependencies: {
		optional: {
			"builtin:attendance": "^0.9.0",
			"builtin:calendar": "^0.11.0",
			"builtin:mail": "^0.7.0",
			"builtin:meetings": "^0.12.0",
			"builtin:motions": "^0.10.0",
			"builtin:people": "^0.7.0",
			"builtin:printer": "^0.4.0",
			"builtin:retention": "^0.4.0",
			"builtin:search": "^0.4.0",
			"builtin:todos": "^0.14.0",
		},
	},
	permissions: [
		{ id: "example:surface.use", scope: "global", label: m.permission_use },
	],
	syntax: {
		lang: NOTE_LANG,
		body: "text",
		schema: v.strictObject({ by: v.optional(v.string()) }),
		docs: {
			description: m.docs_note,
			example: "```surface-note\n---\nby: anna\n---\nBring the keys\n```",
		},
		checkboxStates: [
			{ char: "*", status: "starred", label: m.starred, icon: "star" },
		],
		identity: {
			namespace: "SURFACE",
			assign: async () => undefined,
			resolve: (id) => referenceLink(id, `/x/example/surface#${id}`),
		},
		lintRules: [renamedAuthor],
		transforms: [
			(tree) => {
				// Counts the parts of the text for whoever reads the tree after it.
				tree.parts = tree.children.length;
			},
		],
	},
	protocolAccess: ["edit", "create", "lifecycle", "attachments"],
	ruleTriggers: [
		{
			id: NOTE_TAKEN,
			label: m.trigger_note_taken,
			config: v.object({
				word: v.pipe(v.optional(v.string(), ""), v.title("trigger_word")),
			}),
		},
	],
	settings: {
		global: greetingSettings,
	},
	ruleActions: [
		{
			id: "example:surface/greet",
			label: m.greet,
			config: v.object({
				to: v.pipe(
					v.optional(
						v.pipe(
							v.string(),
							v.metadata({ widget: "example:surface/person" }),
						),
						"",
					),
					v.title("greet_to"),
				),
			}),
			preview: "previewGreeting",
		},
	],
	hookPoints: [{ name: "saved", modes: ["after"] }],
	slots: [{ name: "note.actions" }],
	components: [{ name: "Note" }],
});
