import * as Y from "@y/y";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { createFoldStore } from "../fold.svelte.ts";
import { foldExtension } from "./folding.ts";

useLocale("en");

const registry = createSyntaxRegistry([]);

const TEXT = [
	"# Protocol",
	"",
	"## Welcome",
	"",
	"Hello there",
	"",
	"## Decisions",
	"",
	"Decided",
].join("\n");

/** The state of an editor on a text with a fold store; the state alone, without a view. */
function editor(text = TEXT) {
	const doc = new Y.Doc();
	const ytext = doc.get("source") as Y.Node;
	ytext.insert(0, text);
	const store = createFoldStore(ytext, registry);
	const state = EditorState.create({
		doc: text,
		extensions: foldExtension({
			store,
			registry,
			idPrefix: "p",
			labelOf: (lang) => lang,
			announce: () => {},
		}),
	});
	return { store, state };
}

describe("the caret rule of the source editor", () => {
	it("moves a caret that lands in a collapsed section to the end of its heading", () => {
		const { store, state } = editor();
		store.setCollapsed(TEXT.indexOf("## Welcome"), true);
		const next = state.update({
			selection: { anchor: TEXT.indexOf("Hello") + 2 },
		}).state;
		expect(next.selection.main.head).toBe(
			TEXT.indexOf("## Welcome") + "## Welcome".length,
		);
	});

	it("leaves a caret in visible text where it is", () => {
		const { store, state } = editor();
		store.setCollapsed(TEXT.indexOf("## Welcome"), true);
		const target = TEXT.indexOf("Decided") + 3;
		const next = state.update({ selection: { anchor: target } }).state;
		expect(next.selection.main.head).toBe(target);
	});

	it("leaves a caret before the first heading where it is", () => {
		const text = `\n${TEXT}`;
		const { store, state } = editor(text);
		store.setCollapsed(text.indexOf("## Welcome"), true);
		const next = state.update({ selection: { anchor: 0 } }).state;
		expect(next.selection.main.head).toBe(0);
	});

	it("does nothing while no heading is collapsed", () => {
		const { state } = editor();
		const next = state.update({
			selection: { anchor: TEXT.indexOf("Hello") + 2 },
		}).state;
		expect(next.selection.main.head).toBe(TEXT.indexOf("Hello") + 2);
	});
});
