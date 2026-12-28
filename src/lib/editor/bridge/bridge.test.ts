import * as Y from "@y/y";
import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { VisualBridge } from "./bridge.ts";
import { projectDocument } from "./projection.ts";

const NAME = "protocol";

/** A client with its own document holding `text`. */
function client(text: string, clientID = 1) {
	const doc = new Y.Doc();
	doc.clientID = clientID;
	const origin = { clientID };
	doc.transact(() => {
		doc.get(NAME).insert(0, text);
	}, "initial");
	const bridge = new VisualBridge(doc, NAME, origin);
	return { doc, bridge, origin };
}

/** The visual view must equal the projection of the text. */
function expectInSync(bridge: VisualBridge) {
	expect(bridge.view.toJSON()).toEqual(projectDocument(bridge.source).toJSON());
}

describe("VisualBridge", () => {
	it("starts with the projection of the text", () => {
		const { bridge } = client("# Title\n\nBody");
		expect(bridge.source).toBe("# Title\n\nBody");
		expectInSync(bridge);
	});

	it("re-projects the view when the text changes from elsewhere", () => {
		const { doc, bridge } = client("Body");
		doc.transact(() => {
			doc.get(NAME).insert(0, "# ");
		}, "remote");
		expect(bridge.source).toBe("# Body");
		expect(bridge.view.child(0).type.name).toBe("heading");
		expectInSync(bridge);
	});

	it("leaves the view alone when a change does not alter it", () => {
		const { doc, bridge } = client("A\n\nB");
		const before = bridge.view;
		doc.transact(() => {
			doc.get(NAME).insert(0, "");
		}, "remote");
		expect(bridge.view).toBe(before);
	});

	it("types into a paragraph and writes only that text", () => {
		const { bridge } = client("First\n\nSecond");
		bridge.applyVisual({ kind: "insert", block: 1, offset: 6, text: "!" });
		expect(bridge.source).toBe("First\n\nSecond!");
		expectInSync(bridge);
	});

	it("deletes text inside a block", () => {
		const { bridge } = client("First\n\nSecond");
		bridge.applyVisual({ kind: "delete", block: 0, offset: 0, length: 1 });
		expect(bridge.source).toBe("irst\n\nSecond");
		expectInSync(bridge);
	});

	it("turns a paragraph into a heading and back through the level", () => {
		const { bridge } = client("Plain\n\nNext");
		bridge.applyVisual({ kind: "level", block: 0, level: 2 });
		expect(bridge.source).toBe("## Plain\n\nNext");
		bridge.applyVisual({ kind: "level", block: 0, level: 4 });
		expect(bridge.source).toBe("#### Plain\n\nNext");
		expectInSync(bridge);
	});

	it("does nothing for a level that is already set", () => {
		const { bridge, doc } = client("## Same");
		const before = doc.get(NAME).toString();
		bridge.applyVisual({ kind: "level", block: 0, level: 2 });
		expect(bridge.source).toBe(before);
	});

	it("splits a block in two paragraphs", () => {
		const { bridge } = client("Alpha Beta");
		bridge.applyVisual({ kind: "split", block: 0, offset: 5 });
		expect(bridge.source).toBe("Alpha\n\n Beta");
		expect(bridge.view.childCount).toBe(2);
		expectInSync(bridge);
	});

	it("splits at the very end, which appends a block", () => {
		const { bridge } = client("Only");
		bridge.applyVisual({ kind: "split", block: 0, offset: 4 });
		expect(bridge.source).toBe("Only\n\n");
		expectInSync(bridge);
	});

	it("splits at the very start, which inserts a block in front", () => {
		const { bridge } = client("First\n\nSecond");
		bridge.applyVisual({ kind: "split", block: 0, offset: 0 });
		expect(bridge.source).toBe("\n\nFirst\n\nSecond");
		expectInSync(bridge);
	});

	it("writes a block in front of the others when the text there is split", () => {
		const { bridge } = client("A\n\nB\n\nC");
		bridge.applyVisual({ kind: "split", block: 1, offset: 0 });
		expect(bridge.source).toBe("A\n\n\n\nB\n\nC");
		expectInSync(bridge);
	});

	it("types into a raw block as text", () => {
		const { bridge } = client("```\ncode\n```");
		expect(bridge.view.child(0).type.name).toBe("rawBlock");
		bridge.applyVisual({ kind: "insert", block: 0, offset: 0, text: "x" });
		expectInSync(bridge);
	});

	it("inserts and deletes source text, which the view follows", () => {
		const { bridge } = client("Body");
		bridge.insertSource(0, "## ");
		expect(bridge.view.child(0).type.name).toBe("heading");
		bridge.deleteSource(0, 3);
		expect(bridge.source).toBe("Body");
		expectInSync(bridge);
	});

	it("undoes and redoes this client's edits", () => {
		const { bridge } = client("One\n\nTwo");
		bridge.applyVisual({ kind: "insert", block: 0, offset: 3, text: "!" });
		expect(bridge.source).toBe("One!\n\nTwo");
		bridge.undo();
		expect(bridge.source).toBe("One\n\nTwo");
		expectInSync(bridge);
		bridge.redo();
		expect(bridge.source).toBe("One!\n\nTwo");
		expectInSync(bridge);
	});

	it("keeps another client's edit when this client undoes", () => {
		const first = client("Alpha", 1);
		const second = new Y.Doc();
		second.clientID = 2;
		Y.applyUpdate(second, Y.encodeStateAsUpdate(first.doc), "network");
		const other = new VisualBridge(second, NAME, { clientID: 2 });
		first.doc.on("update", (update: Uint8Array, origin: unknown) => {
			if (origin !== "network") {
				Y.applyUpdate(second, update, "network");
			}
		});
		second.on("update", (update: Uint8Array, origin: unknown) => {
			if (origin !== "network") {
				Y.applyUpdate(first.doc, update, "network");
			}
		});
		other.applyVisual({ kind: "insert", block: 0, offset: 5, text: "!" });
		first.bridge.applyVisual({
			kind: "insert",
			block: 0,
			offset: 0,
			text: "> ",
		});
		first.bridge.undo();
		expect(first.bridge.source).toBe("Alpha!");
		expect(other.source).toBe("Alpha!");
		expectInSync(first.bridge);
		expectInSync(other);
	});

	it("writes nothing for a space that the heading marker absorbs", () => {
		const { bridge, doc } = client("##  Title");
		expect(bridge.view.child(0).textContent).toBe("Title");
		bridge.applyVisual({ kind: "insert", block: 0, offset: 0, text: " " });
		expect(doc.get(NAME).toString()).toBe("##  Title");
		expectInSync(bridge);
	});

	it("refreshes an unchanged view as a no-op", () => {
		const { bridge } = client("Text");
		const before = bridge.view;
		bridge.refresh();
		expect(bridge.view).toBe(before);
	});

	it("keeps a text that the edit made into another block shape", () => {
		const { bridge } = client("Paragraph");
		bridge.applyVisual({ kind: "insert", block: 0, offset: 0, text: "# " });
		expect(bridge.source).toBe("# Paragraph");
		expect(bridge.view.child(0).type.name).toBe("heading");
		expectInSync(bridge);
	});
});

describe("VisualBridge with registered block types", () => {
	const registry = createSyntaxRegistry([
		{
			pluginId: "test:todos",
			contribution: {
				lang: "todo",
				bare: "markdown",
				body: "markdown",
				schema: v.object({ status: v.optional(v.string(), "open") }),
			},
		},
	]);

	it("writes a visual edit of a typed body back into its fence", () => {
		const doc = new Y.Doc();
		const origin = {};
		doc.transact(() => {
			doc.get(NAME).insert(0, "```todo\n---\nstatus: open\n---\nSend\n```");
		}, "initial");
		const bridge = new VisualBridge(doc, NAME, origin, registry);
		expect(bridge.view.child(0).type.name).toBe("block:todo");
		bridge.applyVisual({
			kind: "insert",
			block: 0,
			offset: 4,
			text: " minutes",
		});
		expect(bridge.source).toBe(
			"```todo\n---\nstatus: open\n---\nSend minutes\n```",
		);
		expect(bridge.view.toJSON()).toEqual(
			projectDocument(bridge.source, registry).toJSON(),
		);
	});

	it("keeps a heading's attributes when its text is edited", () => {
		const doc = new Y.Doc();
		const origin = {};
		doc.transact(() => {
			doc.get(NAME).insert(0, "## Budget {internal}");
		}, "initial");
		const bridge = new VisualBridge(doc, NAME, origin);
		bridge.applyVisual({ kind: "insert", block: 0, offset: 6, text: " 2027" });
		expect(bridge.source).toBe("## Budget 2027 {internal}");
	});
});

describe("VisualBridge structural operations", () => {
	const registry = createSyntaxRegistry([]);

	function bridgeOf(text: string) {
		const doc = new Y.Doc();
		const origin = {};
		doc.transact(() => {
			doc.get(NAME).insert(0, text);
		}, "initial");
		return new VisualBridge(doc, NAME, origin, registry);
	}

	it("edits one block's source and keeps the view in step", () => {
		const bridge = bridgeOf("## Budget\n\nBody");
		const changed = bridge.editBlock(0, (source) =>
			source.replace("Budget", "Money"),
		);
		expect(changed).toBe(true);
		expect(bridge.source).toBe("## Money\n\nBody");
		expectInSync(bridge);
	});

	it("leaves the text alone when the change returns the same source or nothing", () => {
		const bridge = bridgeOf("## Budget");
		expect(bridge.editBlock(0, (source) => source)).toBe(false);
		expect(bridge.editBlock(0, () => undefined)).toBe(false);
		expect(bridge.editBlock(5, () => "x")).toBe(false);
		expect(bridge.source).toBe("## Budget");
	});

	it("inserts a block before an existing block, or after the last one", () => {
		const bridge = bridgeOf("First\n\nSecond");
		bridge.insertBlock(1, "Middle");
		expect(bridge.source).toBe("First\n\nMiddle\n\nSecond");
		bridge.insertBlock(3, "Last");
		expect(bridge.source).toBe("First\n\nMiddle\n\nSecond\n\nLast");
		expectInSync(bridge);
	});

	it("moves an agenda item up and down through the structured edit", () => {
		const bridge = bridgeOf(
			"Intro\n\n## One\n\nOne body\n\n## Two\n\nTwo body\n",
		);
		expect(bridge.moveAgendaItem(1, 1)).toBe(true);
		expect(bridge.source).toBe(
			"Intro\n\n## Two\n\nTwo body\n\n## One\n\nOne body\n",
		);
		expectInSync(bridge);
		expect(bridge.moveAgendaItem(3, -1)).toBe(true);
		expect(bridge.source).toBe(
			"Intro\n\n## One\n\nOne body\n\n## Two\n\nTwo body\n",
		);
	});

	it("moves an agenda item to any position in one step", () => {
		const bridge = bridgeOf("## One\n\nA\n\n## Two\n\nB\n\n## Three\n\nC\n");
		expect(bridge.moveAgendaItemTo(4, 0)).toBe(true);
		expect(bridge.source).toBe("## Three\n\nC\n\n## One\n\nA\n\n## Two\n\nB\n");
		expect(bridge.moveAgendaItemTo(0, 0)).toBe(false);
		expect(bridge.moveAgendaItemTo(1, 0)).toBe(false);
		expect(bridge.moveAgendaItemTo(2, 9)).toBe(false);
	});

	it("refuses to move the first item up or the last one down", () => {
		const bridge = bridgeOf("## One\n\nBody\n\n## Two\n\nBody");
		expect(bridge.moveAgendaItem(0, -1)).toBe(false);
		expect(bridge.moveAgendaItem(3, 1)).toBe(false);
		expect(bridge.moveAgendaItem(1, -1)).toBe(false);
		expect(bridge.source).toBe("## One\n\nBody\n\n## Two\n\nBody");
	});
});

describe("VisualBridge dispatch", () => {
	it("writes a document transaction of the editor to the text and keeps its selection", () => {
		const doc = new Y.Doc();
		doc.transact(() => {
			doc.get(NAME).insert(0, "Body");
		}, "initial");
		const bridge = new VisualBridge(doc, NAME, {});
		let notified = 0;
		const stop = bridge.subscribe(() => {
			notified += 1;
		});
		const tr = bridge.state.tr.insertText("x", 2);
		bridge.dispatch(tr);
		expect(bridge.source).toBe("Bxody");
		expect(bridge.state.doc.eq(projectDocument(bridge.source))).toBe(true);
		expect(bridge.state.selection.from).toBe(tr.selection.from);
		expect(notified).toBeGreaterThan(0);
		stop();
		const after = notified;
		bridge.dispatch(bridge.state.tr.setSelection(bridge.state.selection));
		expect(notified).toBe(after);
	});

	it("applies a selection-only transaction without writing the text", () => {
		const doc = new Y.Doc();
		doc.transact(() => {
			doc.get(NAME).insert(0, "Body");
		}, "initial");
		const bridge = new VisualBridge(doc, NAME, {});
		const updates: Uint8Array[] = [];
		doc.on("update", (update: Uint8Array) => updates.push(update));
		bridge.dispatch(bridge.state.tr.setSelection(bridge.state.selection));
		expect(updates).toHaveLength(0);
		expect(bridge.source).toBe("Body");
	});
});

describe("VisualBridge caret", () => {
	it("keeps the caret in the block an edit changes", () => {
		const doc = new Y.Doc();
		doc.transact(() => {
			doc.get(NAME).insert(0, "## Budget\n\nBody");
		}, "initial");
		const bridge = new VisualBridge(doc, NAME, {});
		bridge.dispatch(
			bridge.state.tr.setSelection(TextSelection.create(bridge.state.doc, 3)),
		);
		expect(bridge.editBlock(0, (source) => `${source} {internal}`)).toBe(true);
		expect(bridge.source).toBe("## Budget {internal}\n\nBody");
		expect(bridge.state.doc.resolve(bridge.state.selection.from).index(0)).toBe(
			0,
		);
	});
});

describe("VisualBridge edge cases", () => {
	const registry = createSyntaxRegistry([]);

	function bridgeOf(text: string) {
		const doc = new Y.Doc();
		doc.transact(() => {
			doc.get(NAME).insert(0, text);
		}, "initial");
		return new VisualBridge(doc, NAME, {}, registry);
	}

	it("gives the text offset where a top-level block starts", () => {
		const bridge = bridgeOf("## One\n\nBody");
		expect(bridge.blockStart(0)).toBe(0);
		expect(bridge.blockStart(1)).toBe(8);
	});

	it("decodes a cursor that another document made to nothing", () => {
		const bridge = bridgeOf("Body");
		const foreign = new Y.Doc();
		foreign.clientID = 99;
		const text = foreign.get(NAME);
		text.insert(0, "Elsewhere");
		const encoded = Array.from(
			Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, 2)),
		);
		expect(bridge.decodeCursor(encoded)).toBeUndefined();
	});

	it("refuses to edit a block that does not exist", () => {
		const bridge = bridgeOf("Body");
		expect(bridge.editBlock(3, () => "x")).toBe(false);
		expect(bridge.source).toBe("Body");
	});

	it("keeps the caret in its own block when another block is edited", () => {
		const bridge = bridgeOf("## One\n\nBody");
		bridge.dispatch(
			bridge.state.tr.setSelection(TextSelection.create(bridge.state.doc, 8)),
		);
		expect(bridge.editBlock(0, (source) => source.replace("One", "Uno"))).toBe(
			true,
		);
		expect(bridge.source).toBe("## Uno\n\nBody");
		expect(bridge.state.doc.resolve(bridge.state.selection.from).index(0)).toBe(
			1,
		);
	});

	it("removes the block the caret is in, and keeps the view in step", () => {
		const bridge = bridgeOf("## One\n\nBody");
		bridge.dispatch(
			bridge.state.tr.setSelection(TextSelection.create(bridge.state.doc, 8)),
		);
		expect(bridge.editBlock(1, () => "")).toBe(true);
		expect(bridge.source).toBe("## One\n\n");
		expect(bridge.view.childCount).toBe(1);
		expectInSync(bridge);
	});

	it("moves an agenda item only when the index is one, and only inside the agenda", () => {
		const bridge = bridgeOf("Intro\n\n## One\n\nA\n\n## Two\n\nB");
		expect(bridge.moveAgendaItem(0, 1)).toBe(false);
		expect(bridge.moveAgendaItem(1, -1)).toBe(false);
		expect(bridge.moveAgendaItem(3, -1)).toBe(true);
		expect(bridge.source.indexOf("## Two")).toBeLessThan(
			bridge.source.indexOf("## One"),
		);
		expect(bridge.moveAgendaItemTo(0, 1)).toBe(false);
		expect(bridge.moveAgendaItemTo(1, 0)).toBe(false);
	});

	it("writes nothing when a transaction leaves the document as it is", () => {
		const bridge = bridgeOf("## One");
		bridge.dispatch(
			bridge.state.tr.setNodeMarkup(0, undefined, {
				...bridge.view.child(0).attrs,
			}),
		);
		expect(bridge.source).toBe("## One");
		expectInSync(bridge);
	});
});

describe("what a transaction tells a plugin", () => {
	const key = new PluginKey<string>("note");

	/** A bridge with a plugin that keeps what the last transaction told it. */
	function noted(text: string) {
		const { bridge } = client(text);
		bridge.setPlugins([
			new Plugin<string>({
				key,
				state: {
					init: () => "",
					apply: (tr, note) => (tr.getMeta(key) as string | undefined) ?? note,
				},
			}),
		]);
		return { bridge, note: () => key.getState(bridge.state) };
	}

	it("arrives when the transaction changes the text as well", () => {
		const { bridge, note } = noted("Body");
		bridge.dispatch(bridge.state.tr.insertText("x", 1).setMeta(key, "typed"));
		expect(bridge.source).toBe("xBody");
		expect(note()).toBe("typed");
	});

	it("arrives when the text gives the block another form", () => {
		const { bridge, note } = noted("Body");
		bridge.dispatch(bridge.state.tr.insertText("## ", 1).setMeta(key, "made"));
		expect(bridge.view.child(0).type.name).toBe("heading");
		expect(note()).toBe("made");
	});

	it("does not arrive with a change that is refused", () => {
		const { bridge, note } = noted("## One");
		bridge.setAgendaLock({ locked: true, override: false });
		bridge.dispatch(bridge.state.tr.insertText("x", 1).setMeta(key, "typed"));
		expect(bridge.source).toBe("## One");
		expect(note()).toBe("");
	});
});

describe("VisualBridge read-only", () => {
	const registry = createSyntaxRegistry([]);

	function readOnlyBridge(text: string) {
		const doc = new Y.Doc();
		doc.transact(() => {
			doc.get(NAME).insert(0, text);
		}, "initial");
		const bridge = new VisualBridge(doc, NAME, {}, registry);
		bridge.setReadOnly(true);
		return { doc, bridge };
	}

	it("refuses every change of this client and keeps the text", () => {
		const { doc, bridge } = readOnlyBridge("## Agenda\n\n## Second\n\nBody");
		const updates: Uint8Array[] = [];
		doc.on("update", (update: Uint8Array) => updates.push(update));
		bridge.dispatch(bridge.state.tr.insertText("x", 2));
		expect(bridge.source).toBe("## Agenda\n\n## Second\n\nBody");
		expect(
			bridge.editBlock(0, (source) => source.replace("Agenda", "Plan")),
		).toBe(false);
		expect(bridge.moveAgendaItemTo(1, 0)).toBe(false);
		bridge.editFrontMatter(0, "", "title", "Changed");
		bridge.undo();
		bridge.redo();
		expect(bridge.source).toBe("## Agenda\n\n## Second\n\nBody");
		expect(updates).toHaveLength(0);
	});

	it("refuses the source changes too", () => {
		const { doc, bridge } = readOnlyBridge("Body");
		const updates: Uint8Array[] = [];
		doc.on("update", (update: Uint8Array) => updates.push(update));
		bridge.insertSource(0, "x");
		bridge.deleteSource(0, 2);
		expect(bridge.source).toBe("Body");
		expect(updates).toHaveLength(0);
	});

	it("accepts the changes again when the read-only state is lifted", () => {
		const { bridge } = readOnlyBridge("Body");
		bridge.setReadOnly(false);
		bridge.dispatch(bridge.state.tr.insertText("x", 1));
		expect(bridge.source).toBe("xBody");
	});

	it("still applies the collaborators' changes while read-only", () => {
		const { doc, bridge } = readOnlyBridge("Body");
		const other = new Y.Doc();
		Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
		other.get(NAME).insert(0, "Ben: ");
		Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));
		expect(bridge.source).toBe("Ben: Body");
	});
});

describe("VisualBridge with an agenda lock", () => {
	const AGENDA = "## One\n\nbody\n\n## Two\n\nmore\n";
	const LOCKED = { locked: true, override: false };

	it("refuses a new agenda item, a level change and a source insert, and keeps the view in step", () => {
		const { bridge } = client(AGENDA);
		bridge.setAgendaLock(LOCKED);

		bridge.insertBlock(0, "## Zero");
		expect(bridge.source).toBe(AGENDA);
		expectInSync(bridge);

		bridge.applyVisual({ kind: "level", block: 0, level: 3 });
		expect(bridge.source).toBe(AGENDA);
		expectInSync(bridge);

		bridge.insertSource(0, "## Zero\n\n");
		expect(bridge.source).toBe(AGENDA);
		expectInSync(bridge);
	});

	it("refuses a deletion from a heading of a locked agenda", () => {
		const { bridge } = client(AGENDA);
		bridge.setAgendaLock(LOCKED);
		bridge.deleteSource(0, 3);
		expect(bridge.source).toBe(AGENDA);
		expectInSync(bridge);
	});

	it("refuses to move an agenda item", () => {
		const { bridge } = client(AGENDA);
		bridge.setAgendaLock(LOCKED);
		expect(bridge.moveAgendaItemTo(0, 1)).toBe(false);
		expect(bridge.moveAgendaItem(2, -1)).toBe(false);
		expect(bridge.source).toBe(AGENDA);
	});

	it("keeps the content of the items editable", () => {
		const { bridge } = client(AGENDA);
		bridge.setAgendaLock(LOCKED);
		bridge.applyVisual({ kind: "insert", block: 1, offset: 0, text: "x" });
		expect(bridge.source).toBe("## One\n\nxbody\n\n## Two\n\nmore\n");
		expectInSync(bridge);
	});

	it("allows the structure to change for a user with the override, and when the agenda is not locked", () => {
		const overriding = client(AGENDA);
		overriding.bridge.setAgendaLock({ locked: true, override: true });
		overriding.bridge.insertBlock(0, "## Zero");
		expect(overriding.bridge.source.startsWith("## Zero\n")).toBe(true);

		const unlocked = client(AGENDA);
		unlocked.bridge.setAgendaLock({ locked: false, override: false });
		expect(unlocked.bridge.moveAgendaItemTo(0, 1)).toBe(true);

		const cleared = client(AGENDA);
		cleared.bridge.setAgendaLock(LOCKED);
		cleared.bridge.setAgendaLock(undefined);
		cleared.bridge.insertBlock(0, "## Zero");
		expect(cleared.bridge.source.startsWith("## Zero\n")).toBe(true);
	});
});

describe("the user's empty line", () => {
	/** The view's blocks as text, one entry per block. */
	const shown = (bridge: VisualBridge) =>
		bridge.view.children.map((node) => node.textContent);
	/** The block index and the offset of the caret. */
	const caret = (bridge: VisualBridge) => {
		const { $head } = bridge.state.selection;
		return [$head.index(0), $head.parentOffset];
	};

	it("is in this view only, and is written when text is typed in it", () => {
		const { bridge } = client("A\n\nB");
		bridge.openLine(1);
		expect(shown(bridge)).toEqual(["A", "", "B"]);
		expect(caret(bridge)).toEqual([1, 0]);
		expect(bridge.emptyLine).toBe(1);
		expect(bridge.source).toBe("A\n\nB");
		bridge.dispatch(bridge.state.tr.insertText("x"));
		expect(bridge.source).toBe("A\n\nx\n\nB");
		expect(caret(bridge)).toEqual([1, 1]);
		expect(bridge.emptyLine).toBeUndefined();
		expectInSync(bridge);
	});

	it("is written after the last block, and before the first", () => {
		const { bridge } = client("A\n");
		bridge.openLine(1);
		bridge.dispatch(bridge.state.tr.insertText("x"));
		expect(bridge.source).toBe("A\n\nx\n");
		bridge.openLine(0);
		bridge.dispatch(bridge.state.tr.insertText("y"));
		expect(bridge.source).toBe("y\n\nA\n\nx\n");
	});

	it("stays open for white space, which is not text in Markdown", () => {
		const { bridge } = client("A");
		bridge.openLine(1);
		bridge.dispatch(bridge.state.tr.insertText(" "));
		expect(bridge.source).toBe("A");
		expect(shown(bridge)).toEqual(["A", ""]);
		expect(caret(bridge)).toEqual([1, 0]);
	});

	it("opens where a paragraph's text is deleted", () => {
		const { bridge } = client("A\n\nB\n\nC");
		const at = bridge.positionAt(3);
		bridge.dispatch(
			bridge.state.tr.setSelection(
				TextSelection.create(bridge.view, at, at + 1),
			),
		);
		bridge.dispatch(bridge.state.tr.deleteSelection());
		expect(shown(bridge)).toEqual(["A", "", "C"]);
		expect(caret(bridge)).toEqual([1, 0]);
	});

	it("closes, and there is only ever one", () => {
		const { bridge } = client("A\n\nB");
		bridge.closeLine();
		bridge.openLine(1);
		bridge.openLine(3);
		expect(shown(bridge)).toEqual(["A", "B", ""]);
		bridge.closeLine();
		expectInSync(bridge);
	});

	it("does not open in an empty text, nor in a read-only editor, which closes it", () => {
		const empty = client("").bridge;
		empty.openLine(1);
		expect(empty.view.childCount).toBe(1);
		const { bridge } = client("A");
		bridge.openLine(1);
		bridge.setReadOnly(true);
		expectInSync(bridge);
		bridge.openLine(1);
		expectInSync(bridge);
	});

	it("keeps its place, with the caret, while others write", () => {
		const { doc, bridge } = client("A\n\nB");
		bridge.openLine(1);
		doc.transact(() => {
			doc.get(NAME).insert(0, "New\n\n");
			doc.get(NAME).insert(6, "!");
		}, "remote");
		expect(shown(bridge)).toEqual(["New", "A!", "", "B"]);
		expect(caret(bridge)).toEqual([2, 0]);
		doc.transact(() => {
			doc.get(NAME).delete(0, doc.get(NAME).length);
		}, "remote");
		expect(shown(bridge)).toEqual([""]);
		expect(bridge.emptyLine).toBeUndefined();
	});

	it("has the marks of its place, so that text typed inside an internal part keeps the caret", () => {
		const { bridge } = client("## Plan {internal}\n\nBody");
		bridge.openLine(2);
		expect(bridge.view.child(2).attrs.internal).toBe(true);
		bridge.dispatch(bridge.state.tr.insertText("x"));
		expect(caret(bridge)).toEqual([2, 1]);
	});

	it("has no marks of its own after a fence that is still open, where the text goes into the fence", () => {
		const { bridge } = client("```\nopen");
		bridge.openLine(1);
		expect(shown(bridge)).toEqual(["```\nopen", ""]);
		expect(bridge.view.child(1).attrs.internal).toBe(false);
	});

	it("maps the positions around it to the text and back", () => {
		const { bridge } = client("Ab\n\nCd");
		bridge.openLine(1);
		const line = bridge.state.selection.head;
		expect(bridge.offsetAt(line)).toBe(2);
		expect(bridge.blockStart(1)).toBe(2);
		expect(bridge.blockStart(2)).toBe(4);
		for (const offset of [0, 2, 4, 6]) {
			expect(bridge.offsetAt(bridge.positionAt(offset))).toBe(offset);
		}
	});

	it("takes a block in its place, with the caret at its end", () => {
		const { bridge } = client("A\n\nB");
		bridge.openLine(1);
		expect(bridge.editBlock(1, () => undefined)).toBe(false);
		expect(bridge.editBlock(1, (source) => source)).toBe(false);
		expect(bridge.editBlock(1, () => "- ")).toBe(true);
		expect(bridge.source).toBe("A\n\n- \n\nB");
		bridge.dispatch(bridge.state.tr.insertText("x"));
		expect(bridge.source).toBe("A\n\n- x\n\nB");
	});

	it("does not shift the blocks that other operations address", () => {
		const { bridge } = client("## One\n\nA\n\n## Two\n\nB");
		bridge.openLine(2);
		expect(bridge.editBlock(4, (source) => `${source}!`)).toBe(true);
		expect(bridge.source).toBe("## One\n\nA\n\n## Two\n\nB!");
		bridge.insertBlock(5, "C");
		expect(bridge.source).toBe("## One\n\nA\n\n## Two\n\nB!\n\nC");
		expect(bridge.moveAgendaItem(3, -1)).toBe(true);
		expect(bridge.source).toBe("## Two\n\nB!\n\nC\n\n## One\n\nA\n");
	});
});

describe("splitting a paragraph at the caret", () => {
	/** A client with the text between two offsets of the source selected. */
	function selected(text: string, from: number, to = from) {
		const { bridge } = client(text);
		bridge.dispatch(
			bridge.state.tr.setSelection(
				TextSelection.create(
					bridge.state.doc,
					bridge.positionAt(from),
					bridge.positionAt(to),
				),
			),
		);
		return bridge;
	}

	it("makes a paragraph of what follows, without the white space around the split", () => {
		const bridge = selected("One two", 3);
		bridge.splitParagraph();
		expect(bridge.source).toBe("One\n\ntwo");
		bridge.dispatch(bridge.state.tr.insertText("x"));
		expect(bridge.source).toBe("One\n\nxtwo");
	});

	it("keeps the level and the attributes of a heading on its first part", () => {
		const bridge = selected("## One two {internal}", 6);
		bridge.splitParagraph();
		expect(bridge.source).toBe("## One {internal}\n\ntwo");
	});

	it("replaces the selected text, and opens an empty line where nothing follows it", () => {
		const end = selected("One two\n\nC", 3, 7);
		end.splitParagraph();
		expect(end.source).toBe("One\n\nC");
		expect(end.emptyLine).toBe(1);
		const start = selected("One two\n\nC", 0, 4);
		start.splitParagraph();
		expect(start.source).toBe("two\n\nC");
		expect(start.emptyLine).toBeUndefined();
	});
});

describe("the caret after an edit that gives its block another form", () => {
	it("stays in a heading, whose public title changes with its text", () => {
		const { bridge } = client("## Abc\n\nC");
		const at = bridge.positionAt(4);
		bridge.dispatch(bridge.state.tr.insertText("x", at));
		bridge.dispatch(
			bridge.state.tr.setSelection(TextSelection.create(bridge.view, at + 1)),
		);
		bridge.dispatch(bridge.state.tr.insertText("y"));
		expect(bridge.source).toBe("## Axybc\n\nC");
		expect(bridge.state.selection.head).toBe(at + 2);
	});

	it("is behind the marker that turns a paragraph into a heading", () => {
		const { bridge } = client("##");
		bridge.dispatch(
			bridge.state.tr.setSelection(TextSelection.create(bridge.view, 3)),
		);
		bridge.dispatch(bridge.state.tr.insertText(" "));
		expect(bridge.view.child(0).type.name).toBe("heading");
		bridge.dispatch(bridge.state.tr.insertText("T"));
		expect(bridge.source).toBe("## T");
	});
});

describe("VisualBridge block source", () => {
	it("reads the Markdown of a block, and nothing for the user's empty line or an index with no block", () => {
		const doc = new Y.Doc();
		doc.transact(() => {
			doc.get(NAME).insert(0, "## Budget\n\nBody");
		}, "initial");
		const bridge = new VisualBridge(doc, NAME, {}, createSyntaxRegistry([]));
		expect(bridge.blockSource(0)).toBe("## Budget");
		expect(bridge.blockSource(9)).toBe("");
		bridge.openLine(2);
		expect(bridge.blockSource(2)).toBe("");
	});
});

describe("VisualBridge editBlock caret", () => {
	it("puts the caret at the given offset of the edited block", () => {
		const doc = new Y.Doc();
		doc.transact(() => {
			doc.get(NAME).insert(0, "Met about #Bud\n\nBody");
		}, "initial");
		const bridge = new VisualBridge(doc, NAME, {}, createSyntaxRegistry([]));
		bridge.editBlock(
			0,
			(source) => source.replace("#Bud", "#Budget"),
			"Met about #Budget".length,
		);
		expect(bridge.source).toBe("Met about #Budget\n\nBody");
		expect(bridge.state.selection.from - 1).toBe("Met about #Budget".length);
	});
});
