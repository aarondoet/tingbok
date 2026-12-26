/*
 * The convergence fuzz through the real editor (ADR 0050): the same seeded runs as the Node harness
 * (tests/collab), but one client's visual edits are ProseMirror transactions of a mounted editor view,
 * dispatched the way the visual editor dispatches them. Two clients share a protocol's text through
 * delayed, reordered and duplicated updates; after the network drains and the clients exchange their
 * state, both hold the same text and each view equals the projection of that text.
 *
 * A failing seed is replayed with the seed in the test name.
 */
import * as Y from "@y/y";
import { describe, expect, it } from "vitest";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, EditorView } from "@tiptap/pm/view";
import { random } from "../../../../tests/collab/harness.ts";
import { VisualBridge } from "../bridge/bridge.ts";
import { createSessionUndo } from "../undo.ts";
import { projectDocument } from "../bridge/projection.ts";
import { visualSchemaFor, CORE_REGISTRY } from "../bridge/schema.ts";

const NAME = "source";
const NETWORK = "network";
const SEEDS = Array.from({ length: 40 }, (_, index) => index + 1);
const STEPS = 60;
const VISUAL_TEXT = ["a", "b", " ", "#", "*", "-", "1", "."];
const SOURCE_TEXT = ["a", " ", "## ", "\n\n", "- ", "`", "```\n", "1. ", ">"];
const INITIAL =
	"# Protocol\n\n## One\n\nFirst paragraph.\n\n- item\n- item two\n\n## Two\n\nSecond.\n";

/** A client: its document, its bridge and the updates waiting for delivery to it. */
/** A bridge whose undo merges no edits, so a seeded run does not depend on the wall clock. */
function newBridge(doc: Y.Doc, origin: object): VisualBridge {
	return new VisualBridge(
		doc,
		NAME,
		origin,
		undefined,
		createSessionUndo(doc.get(NAME) as Y.Node, origin, 0),
	);
}

interface Client {
	readonly doc: Y.Doc;
	readonly bridge: VisualBridge;
	readonly inbox: Uint8Array[];
}

/** Connects two clients: each one's local updates wait in the other's inbox. */
function pair(seed: number): [Client, Client] {
	const first = new Y.Doc();
	first.clientID = seed * 2 + 1;
	first.transact(() => first.get(NAME).insert(0, INITIAL), "initial");
	const second = new Y.Doc();
	second.clientID = seed * 2 + 2;
	Y.applyUpdate(second, Y.encodeStateAsUpdate(first), "initial");
	const a: Client = {
		doc: first,
		bridge: newBridge(first, { client: "a" }),
		inbox: [],
	};
	const b: Client = {
		doc: second,
		bridge: newBridge(second, { client: "b" }),
		inbox: [],
	};
	first.on("update", (update: Uint8Array, origin: unknown) => {
		if (origin !== NETWORK) b.inbox.push(update);
	});
	second.on("update", (update: Uint8Array, origin: unknown) => {
		if (origin !== NETWORK) a.inbox.push(update);
	});
	return [a, b];
}

/** Delivers one pending update of a client, chosen by the generator, sometimes twice. */
function deliver(client: Client, next: () => number): void {
	if (client.inbox.length === 0) return;
	const index = Math.floor(next() * client.inbox.length);
	const [update] = client.inbox.splice(index, 1);
	if (update === undefined) return;
	Y.applyUpdate(client.doc, update, NETWORK);
	if (next() < 0.1) Y.applyUpdate(client.doc, update, NETWORK);
}

/** One position inside the content of a random top-level block of a view. */
function randomPosition(view: EditorView, next: () => number): number {
	const { doc } = view.state;
	const index = Math.floor(next() * doc.childCount);
	let start = 0;
	for (let current = 0; current < index; current += 1) {
		start += doc.child(current).nodeSize;
	}
	const node = doc.child(index);
	return start + 1 + Math.floor(next() * (node.content.size + 1));
}

/** One visual edit of the mounted editor, as a transaction the editor dispatches. */
function visualStep(view: EditorView, next: () => number): void {
	const roll = next();
	const position = randomPosition(view, next);
	const { schema } = visualSchemaFor(CORE_REGISTRY);
	let tr = view.state.tr;
	if (roll < 0.5) {
		const chars = VISUAL_TEXT;
		tr = tr.insertText(
			chars[Math.floor(next() * chars.length)] as string,
			position,
		);
	} else if (roll < 0.7) {
		tr = tr.delete(
			position,
			Math.min(position + 1, view.state.doc.content.size),
		);
	} else if (roll < 0.8) {
		try {
			tr = tr.split(position);
		} catch {
			return;
		}
	} else {
		const resolved = view.state.doc.resolve(position);
		const node = resolved.parent;
		const start = resolved.before(1);
		if (node.type.name === "paragraph") {
			tr = tr.setNodeMarkup(start, schema.nodes.heading, { level: 2 });
		} else if (node.type.name === "heading") {
			tr = tr.setNodeMarkup(start, schema.nodes.paragraph);
		} else {
			return;
		}
	}
	view.dispatch(tr);
}

/** One source edit, as the source editor makes it. */
function sourceStep(client: Client, next: () => number): void {
	const text = client.bridge.source;
	const position = Math.floor(next() * (text.length + 1));
	if (next() < 0.7) {
		const chars = SOURCE_TEXT;
		client.bridge.insertSource(
			position,
			chars[Math.floor(next() * chars.length)] as string,
		);
	} else if (position < text.length) {
		client.bridge.deleteSource(position, 1);
	}
}

/** Changes an extension wants to make once the current step is over. */
const queued: (() => void)[] = [];

/** Runs one seeded run and checks the invariants at its end. */
function runSeed(
	seed: number,
	plugins: (view: () => EditorView) => readonly Plugin[] = () => [],
): void {
	const next = random(seed);
	const [a, b] = pair(seed);
	const host = document.createElement("div");
	document.body.append(host);
	const view: EditorView = new EditorView(host, {
		state: a.bridge.state,
		dispatchTransaction(transaction) {
			a.bridge.dispatch(transaction);
			view.updateState(a.bridge.state);
		},
	});
	a.bridge.subscribe(() => view.updateState(a.bridge.state));
	a.bridge.setPlugins(plugins(() => view));
	for (let step = 0; step < STEPS; step += 1) {
		const roll = next();
		if (roll < 0.3) visualStep(view, next);
		else if (roll < 0.5) sourceStep(b, next);
		else if (roll < 0.55) a.bridge.undo();
		else if (roll < 0.6) b.bridge.undo();
		else if (roll < 0.62) a.bridge.redo();
		else if (roll < 0.9) deliver(a, next);
		else deliver(b, next);
		for (const change of queued.splice(0)) change();
	}
	// Drain the network, then exchange the states, as a reconnect does.
	while (a.inbox.length > 0 || b.inbox.length > 0) {
		deliver(a, next);
		deliver(b, next);
		for (const change of queued.splice(0)) change();
	}
	Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc), NETWORK);
	Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc), NETWORK);
	const text = a.bridge.source;
	expect(b.bridge.source, `seed ${seed}`).toBe(text);
	expect(view.state.doc.eq(projectDocument(text)), `seed ${seed}`).toBe(true);
	expect(b.bridge.view.eq(projectDocument(text)), `seed ${seed}`).toBe(true);
	view.destroy();
	host.remove();
}

describe("the convergence fuzz through the editor", () => {
	for (const seed of SEEDS) {
		it(`converges for seed ${seed}`, () => {
			runSeed(seed);
		});
	}
});

/** What an extension of a plugin may do: state and decorations of its own, and changes it dispatches. */
function extension(seed: number) {
	return (view: () => EditorView): Plugin[] => {
		const next = random(seed + 1000);
		let changing = false;
		const key = new PluginKey<number>("acme");
		return [
			new Plugin<number>({
				key,
				state: {
					init: () => 0,
					apply: (tr, count) => (tr.docChanged ? count + 1 : count),
				},
				props: {
					decorations: (state) =>
						DecorationSet.create(
							state.doc,
							Array.from({ length: state.doc.childCount }, (_, index) =>
								Decoration.widget(
									state.doc.resolve(0).posAtIndex(index, 0),
									() => document.createElement("i"),
								),
							),
						),
				},
				view: () => ({
					update(current, before) {
						if (changing || current.state.doc.eq(before.doc)) return;
						if (next() > 0.1) return;
						changing = true;
						// Not inside the update: the bridge may still be taking in a change of the text.
						queued.push(() => {
							view().dispatch(
								view().state.tr.insertText("x", randomPosition(view(), next)),
							);
							changing = false;
						});
					},
				}),
			}),
		];
	};
}

describe("the convergence fuzz with an extension of a plugin", () => {
	for (const seed of SEEDS) {
		it(`converges for seed ${seed}`, () => {
			runSeed(seed, extension(seed));
		});
	}
});
