/*
 * The convergence harness of the bridge (ADR 0048): N simulated clients share one Yjs document, each
 * with a visual bridge. A seeded random run mixes visual edits, source edits, undo and redo with the
 * delivery of updates, which is delayed (messages wait in a pool), reordered (any pending message is
 * delivered next) and duplicated. When the network is drained, the invariants must hold:
 *
 * 1. every client holds the same text (after the network is drained and the clients exchanged state);
 * 2. every client's visual view equals the projection of that text.
 *
 * Everything is derived from the seed: the client IDs, the initial text, the operations and the
 * delivery order. A failing seed is replayed with `FUZZ_SEED=<seed>`.
 */
import * as Y from "@y/y";
import { VisualBridge, type VisualOp } from "#lib/editor/bridge/bridge.ts";
import { projectDocument } from "#lib/editor/bridge/projection.ts";
import { createSessionUndo } from "#lib/editor/undo.ts";

/** The origin of updates applied from the network: they are not re-broadcast or undone. */
const NETWORK = "network";
/** The origin of the initial text, shared by every client before the run starts. */
const INITIAL = "initial";
const NAME = "protocol";

/** Blocks the initial texts are made of: headings, lists, code, tables, quotes and junk. */
const BLOCK_POOL = [
	"# Protocol",
	"## Agenda item one",
	"## Agenda item two",
	"### Subheading",
	"Plain paragraph with words.",
	"Second paragraph, *emphasis* and `code`.",
	"- first item\n- second item",
	"```\ncode line\n```",
	"| a | b |\n|---|---|\n| 1 | 2 |",
	"> a quote",
	"---",
	"#no space heading",
	"Setext heading\n==============",
];

/** Characters the visual editor types into a block. */
const VISUAL_TEXT = ["a", "b", " ", "#", "*", "-", "1", "."];
/** Text the source editor types: Markdown syntax, line breaks and fences included. */
const SOURCE_TEXT = [
	"a",
	" ",
	"#",
	"## ",
	"*",
	"- ",
	"`",
	"```",
	"|",
	"\n",
	"\n\n",
	"1. ",
	">",
];

/** A seeded pseudo-random generator (mulberry32): the same seed gives the same sequence. */
export function random(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

interface Client {
	readonly id: number;
	readonly doc: Y.Doc;
	readonly bridge: VisualBridge;
}

interface Message {
	readonly to: number;
	readonly update: Uint8Array;
}

/** A failed run: the seed, the step, and the operations that led to the failure. */
export class FuzzFailure extends Error {
	constructor(seed: number, message: string, trace: readonly string[]) {
		super(
			`seed ${seed}: ${message}\n  trace (last 12 steps):\n${trace
				.slice(-12)
				.map((line) => `    ${line}`)
				.join("\n")}`,
		);
		this.name = "FuzzFailure";
	}
}

/** Runs one seeded scenario and throws `FuzzFailure` when an invariant does not hold. */
export function runSeed(seed: number, steps = 60): void {
	const rand = random(seed);
	const int = (n: number) => Math.floor(rand() * n);
	const pick = <T>(items: readonly T[]): T => items[int(items.length)] as T;
	const trace: string[] = [];
	const clientCount = 2 + int(3);
	const pending: Message[] = [];

	// The initial text is the same on every client, and it is not part of anyone's undo history.
	const first = new Y.Doc();
	first.clientID = 1;
	const blockCount = 2 + int(4);
	const initial = Array.from({ length: blockCount }, () =>
		pick(BLOCK_POOL),
	).join("\n\n");
	first.transact(() => {
		first.get(NAME).insert(0, initial);
	}, INITIAL);
	const docs = [first];
	for (let id = 2; id <= clientCount; id += 1) {
		const doc = new Y.Doc();
		doc.clientID = id;
		Y.applyUpdate(doc, Y.encodeStateAsUpdate(first), NETWORK);
		docs.push(doc);
	}

	const clients: Client[] = docs.map((doc, index) => {
		const origin = { client: index };
		// No merging of edits: undo must not depend on the wall clock, so the run is reproducible.
		const bridge = new VisualBridge(
			doc,
			NAME,
			origin,
			undefined,
			createSessionUndo(doc.get(NAME) as Y.Node, origin, 0),
		);
		doc.on("update", (update: Uint8Array, source: unknown) => {
			if (source === NETWORK) {
				return;
			}
			for (let to = 0; to < clientCount; to += 1) {
				if (to !== index) {
					pending.push({ to, update });
				}
			}
		});
		return { id: index, doc, bridge };
	});

	const deliver = (index: number) => {
		const [message] = pending.splice(index, 1);
		if (message === undefined) {
			return;
		}
		const target = clients[message.to];
		if (target === undefined) {
			return;
		}
		Y.applyUpdate(target.doc, message.update, NETWORK);
	};

	const visualOp = (client: Client): VisualOp | undefined => {
		const view = client.bridge.view;
		// A form node (the protocol's front matter) is an atom with no text: the user edits it through its
		// form, never by typing, so the generator picks among the editable blocks only.
		const editable: number[] = [];
		view.forEach((child, _offset, index) => {
			if (!child.isAtom) editable.push(index);
		});
		if (editable.length === 0) return undefined;
		const block = editable[int(editable.length)] as number;
		const node = view.child(block);
		const length = node.textContent.length;
		const kind = pick([
			"insert",
			"insert",
			"delete",
			"level",
			"split",
		] as const);
		if (kind === "delete" && length > 0) {
			const offset = int(length);
			return { kind, block, offset, length: 1 + int(length - offset) };
		}
		if (kind === "level" && node.type.name !== "rawBlock") {
			return { kind, block, level: 1 + int(4) };
		}
		if (kind === "split") {
			return { kind, block, offset: int(length + 1) };
		}
		return {
			kind: "insert",
			block,
			offset: int(length + 1),
			text: pick(VISUAL_TEXT),
		};
	};

	for (let step = 0; step < steps; step += 1) {
		const roll = rand();
		const client = clients[int(clientCount)] as Client;
		try {
			if (roll < 0.35) {
				const op = visualOp(client);
				if (op?.kind === "split" && rand() < 0.5) {
					// Enter at the end of a block: an empty line that only this client sees.
					trace.push(`client ${client.id} empty line after ${op.block}`);
					client.bridge.openLine(op.block + 1);
				} else if (op !== undefined) {
					trace.push(`client ${client.id} visual ${JSON.stringify(op)}`);
					client.bridge.applyVisual(op);
				}
			} else if (roll < 0.45) {
				const text = client.bridge.source;
				if (rand() < 0.6 || text.length === 0) {
					const position = int(text.length + 1);
					const inserted = pick(SOURCE_TEXT);
					trace.push(
						`client ${client.id} source insert ${position} ${JSON.stringify(inserted)}`,
					);
					client.bridge.insertSource(position, inserted);
				} else {
					const position = int(text.length);
					const length = 1 + int(Math.min(3, text.length - position));
					trace.push(`client ${client.id} source delete ${position} ${length}`);
					client.bridge.deleteSource(position, length);
				}
			} else if (roll < 0.5) {
				if (rand() < 0.6) {
					trace.push(`client ${client.id} undo`);
					client.bridge.undo();
				} else {
					trace.push(`client ${client.id} redo`);
					client.bridge.redo();
				}
			} else if (roll < 0.9 && pending.length > 0) {
				const index = int(pending.length);
				trace.push(`deliver ${index} of ${pending.length}`);
				deliver(index);
			} else if (pending.length > 0) {
				const copy = pending[int(pending.length)];
				if (copy !== undefined) {
					trace.push(`duplicate to ${copy.to}`);
					pending.push(copy);
				}
			}
		} catch (error) {
			throw new FuzzFailure(
				seed,
				`step ${step} threw: ${String(error)}`,
				trace,
			);
		}
	}

	// Drain the network: every pending message (duplicates included) is delivered in random order.
	while (pending.length > 0) {
		deliver(int(pending.length));
	}

	// Anti-entropy: every pair exchanges what the other lacks, as the Yjs sync protocol does on connect
	// and reconnect (steps 1 and 2). Yjs 14 (release candidate rc.30) can lose updates that arrive out
	// of order and stay missing until such an exchange, so the invariants are checked after it.
	for (const from of clients) {
		for (const to of clients) {
			if (from !== to) {
				Y.applyUpdate(
					to.doc,
					Y.encodeStateAsUpdate(from.doc, Y.encodeStateVector(to.doc)),
					NETWORK,
				);
			}
		}
	}

	const texts = clients.map((client) => client.bridge.source);
	if (texts.some((text) => text !== texts[0])) {
		throw new FuzzFailure(
			seed,
			`clients diverged: ${JSON.stringify(texts)}`,
			trace,
		);
	}
	for (const client of clients) {
		// The user's empty line is in one view only, never in the text: the rest of the view is the text.
		client.bridge.closeLine();
		const expected = JSON.stringify(
			projectDocument(client.bridge.source).toJSON(),
		);
		const actual = JSON.stringify(client.bridge.view.toJSON());
		if (actual !== expected) {
			throw new FuzzFailure(
				seed,
				`client ${client.id} view differs from parse(text) for ${JSON.stringify(client.bridge.source)}:\n    view     ${actual}\n    expected ${expected}`,
				trace,
			);
		}
	}
}
