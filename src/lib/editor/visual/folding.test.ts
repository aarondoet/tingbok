import * as Y from "@y/y";
import { describe, expect, it } from "vitest";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import type { Decoration } from "@tiptap/pm/view";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { VisualBridge } from "../bridge/bridge.ts";
import { projectDocument } from "../bridge/projection.ts";
import { createFoldStore } from "../fold.svelte.ts";
import {
	foldControls,
	foldKey,
	foldPlugin,
	keepCaretVisible,
} from "./folding.ts";

useLocale("en");

const registry = createSyntaxRegistry([]);

/**
 * The attributes of a node decoration; undefined for a widget. ProseMirror keeps them on the decoration's
 * type, which its typings do not expose.
 */
function attributesOf(
	decoration: Decoration,
): Record<string, string> | undefined {
	return (decoration as unknown as { type: { attrs?: Record<string, string> } })
		.type.attrs;
}

const TEXT = [
	"# Protocol",
	"",
	"## Welcome",
	"",
	"Hello there",
	"",
	"### Details",
	"",
	"Some detail",
	"",
	"## Decisions",
	"",
	"Decided",
].join("\n");

/** A page: its text, the visual bridge on it and its fold store. */
function page(text = TEXT) {
	const doc = new Y.Doc();
	const ytext = doc.get("source") as Y.Node;
	ytext.insert(0, text);
	const bridge = new VisualBridge(doc, "source", {}, registry);
	const store = createFoldStore(ytext, registry);
	return { doc, ytext, bridge, store };
}

describe("with the user's empty line open", () => {
	it("keeps the sections collapsed, and counts the line in none of them", () => {
		const { bridge, store, ytext } = page();
		store.setCollapsed(ytext.toString().indexOf("## Decisions"), true);
		bridge.openLine(1);
		const fold = foldControls(store, bridge, registry, "p", () => {});
		expect(fold.isCollapsed(2)).toBe(false);
		expect(fold.isCollapsed(6)).toBe(true);
		expect(fold.sectionId(6)).toBe("p-section-6");
	});
});

describe("the caret rule", () => {
	it("waits for the bridge to show the text the store reads", () => {
		const { bridge } = page();
		const other = page("# Only\n\nText");
		const before = bridge.state.selection.from;
		keepCaretVisible(bridge, other.store, registry);
		expect(bridge.state.selection.from).toBe(before);
	});

	it("moves the caret from a section that collapses to the end of its heading", () => {
		const { bridge, store, ytext } = page();
		const inside = bridge.positionAt(ytext.toString().indexOf("Hello") + 2);
		bridge.dispatch(
			bridge.state.tr.setSelection(
				TextSelection.create(bridge.state.doc, inside),
			),
		);
		const heading = ytext.toString().indexOf("## Welcome");
		store.setCollapsed(heading, true);
		keepCaretVisible(bridge, store, registry);
		expect(bridge.state.selection.from).toBe(
			bridge.positionAt(heading + "## Welcome".length),
		);
	});

	it("leaves the caret where it is when its block is visible", () => {
		const { bridge, store, ytext } = page();
		const outside = bridge.positionAt(ytext.toString().indexOf("Decided") + 1);
		bridge.dispatch(
			bridge.state.tr.setSelection(
				TextSelection.create(bridge.state.doc, outside),
			),
		);
		store.setCollapsed(ytext.toString().indexOf("## Welcome"), true);
		keepCaretVisible(bridge, store, registry);
		expect(bridge.state.selection.from).toBe(outside);
	});

	it("moves the caret to the heading that hides it, not to a heading inside the section", () => {
		const { bridge, store, ytext } = page();
		const inside = bridge.positionAt(
			ytext.toString().indexOf("Some detail") + 2,
		);
		bridge.dispatch(
			bridge.state.tr.setSelection(
				TextSelection.create(bridge.state.doc, inside),
			),
		);
		store.setCollapsed(ytext.toString().indexOf("## Welcome"), true);
		store.setCollapsed(ytext.toString().indexOf("### Details"), true);
		keepCaretVisible(bridge, store, registry);
		expect(bridge.state.selection.from).toBe(
			bridge.positionAt(
				ytext.toString().indexOf("## Welcome") + "## Welcome".length,
			),
		);
	});
});

describe("the controls of the heading views", () => {
	it("reports the collapsed state of the foldable headings only", () => {
		const { bridge, store, ytext } = page();
		const fold = foldControls(store, bridge, registry, "p", () => {});
		expect(fold.isCollapsed(0)).toBeUndefined(); // the title is not foldable
		expect(fold.isCollapsed(1)).toBe(false);
		expect(fold.isCollapsed(2)).toBeUndefined(); // a paragraph
		expect(fold.isCollapsed(99)).toBeUndefined(); // no block there
		store.setCollapsed(ytext.toString().indexOf("## Welcome"), true);
		expect(fold.isCollapsed(1)).toBe(true);
	});

	it("names the section and the summary of a collapsed heading, when the section has content", () => {
		const { bridge, store, ytext } = page();
		const fold = foldControls(store, bridge, registry, "p", () => {});
		expect(fold.summaryId(1)).toBe("p-summary-1");
		expect(fold.sectionId(1)).toBeUndefined();
		store.setCollapsed(ytext.toString().indexOf("## Welcome"), true);
		expect(fold.sectionId(1)).toBe("p-section-1");
		// A heading whose section is empty has no section to control.
		const empty = page("## Empty\n\n## Next");
		const emptyFold = foldControls(
			empty.store,
			empty.bridge,
			registry,
			"q",
			() => {},
		);
		empty.store.setCollapsed(0, true);
		expect(emptyFold.sectionId(0)).toBeUndefined();
	});

	it("collapses and expands through the store, announces it, and keeps the caret out of the section", () => {
		const { bridge, store, ytext } = page();
		const announced: string[] = [];
		const fold = foldControls(store, bridge, registry, "p", (message) =>
			announced.push(message),
		);
		let notified = 0;
		const unsubscribe = fold.subscribe(() => {
			notified += 1;
		});
		fold.setCollapsed(1, true);
		expect(fold.isCollapsed(1)).toBe(true);
		expect(announced).toEqual(["Section collapsed"]);
		fold.setCollapsed(1, false);
		expect(fold.isCollapsed(1)).toBe(false);
		expect(announced).toEqual(["Section collapsed", "Section expanded"]);
		expect(notified).toBe(2);
		unsubscribe();
		fold.setCollapsed(1, true);
		expect(notified).toBe(2);
		// A paragraph and a missing block change nothing.
		fold.setCollapsed(2, true);
		fold.setCollapsed(99, true);
		expect(announced).toHaveLength(3);
		expect(ytext.toString()).toBe(TEXT);
	});
});

describe("the fold decorations", () => {
	it("hides the blocks of a collapsed section and marks the first hidden block with the section's id", () => {
		const { store, ytext } = page();
		const doc = projectDocument(ytext.toString(), registry);
		const state = EditorState.create({
			doc,
			plugins: [foldPlugin(store, registry, "p", (lang) => lang)],
		});
		store.setCollapsed(ytext.toString().indexOf("## Welcome"), true);
		const next = state.apply(state.tr.setMeta(foldKey, true));
		const decorations: Decoration[] = foldKey.getState(next)?.find() ?? [];
		const hidden: Decoration[] = decorations.filter(
			(decoration) =>
				attributesOf(decoration) !== undefined &&
				Object.hasOwn(attributesOf(decoration) ?? {}, "hidden"),
		);
		// Welcome's section: its paragraph, the Details subheading and Details' paragraph.
		expect(hidden).toHaveLength(3);
		expect(attributesOf(hidden[0] as Decoration)?.id).toBe("p-section-1");
		expect(
			hidden
				.slice(1)
				.every((decoration) => attributesOf(decoration)?.id === undefined),
		).toBe(true);
		// The summary follows the heading, as a widget at the end of its line.
		const summaries: Decoration[] = decorations.filter(
			(decoration) => attributesOf(decoration) === undefined,
		);
		expect(summaries).toHaveLength(1);
		expect(summaries[0]?.from).toBe(
			doc.child(0).nodeSize + doc.child(1).nodeSize,
		);
	});

	it("shows nothing when the fold state does not match the document it decorates", () => {
		const { store } = page();
		const state = EditorState.create({
			doc: projectDocument("Something else", registry),
			plugins: [foldPlugin(store, registry, "p", (lang) => lang)],
		});
		expect(foldKey.getState(state)?.find()).toEqual([]);
	});
});
