import * as Y from "@y/y";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { blocksOf, type Block } from "./bridge/projection.ts";
import { createFoldStore } from "./fold.svelte.ts";
import { headingLevel, sectionEnd } from "./fold-model.ts";

const NAME = "source";

/** A page's Yjs document with its fold store, the text starting as `text`. */
function page(text: string, clientID: number) {
	const doc = new Y.Doc();
	doc.clientID = clientID;
	const ytext = doc.get(NAME) as Y.Node;
	if (text !== "") {
		doc.transact(() => {
			ytext.insert(0, text);
		}, "initial");
	}
	return { doc, ytext, store: createFoldStore(ytext) };
}

type Page = ReturnType<typeof page>;

/** The top-level blocks of the page's text. */
const blocksIn = (ytext: Y.Node): Block[] => blocksOf(ytext.toString());

/** The start of the heading whose line contains `title`, the first one that does. */
function startOf(ytext: Y.Node, title: string): number {
	const text = ytext.toString();
	const block = blocksIn(ytext).find(
		(candidate) =>
			headingLevel(candidate) !== undefined &&
			text.slice(candidate.start, candidate.end).includes(title),
	);
	if (block === undefined) {
		throw new Error(`no heading ${title}`);
	}
	return block.start;
}

const TEXT = [
	"# Protocol",
	"",
	"## Welcome",
	"",
	"Hello",
	"",
	"## Decisions",
	"",
	"Decided",
].join("\n");

/** Sends a page's updates to another page, as the collaboration server does. */
function sync(from: Page, to: Page) {
	Y.applyUpdate(
		to.doc,
		Y.encodeStateAsUpdate(from.doc, Y.encodeStateVector(to.doc)),
	);
}

describe("the fold store", () => {
	it("collapses and expands a foldable heading", () => {
		const { ytext, store } = page(TEXT, 1);
		const welcome = startOf(ytext, "Welcome");
		expect(store.isCollapsed(welcome)).toBe(false);
		expect(store.setCollapsed(welcome, true)).toBe(true);
		expect(store.isCollapsed(welcome)).toBe(true);
		expect(store.collapsedStarts()).toEqual([welcome]);
		expect(store.setCollapsed(welcome, false)).toBe(true);
		expect(store.collapsedStarts()).toEqual([]);
	});

	it("refuses a start that is not a foldable heading", () => {
		const { ytext, store } = page(TEXT, 1);
		const title = startOf(ytext, "Protocol");
		const paragraph = blocksIn(ytext)[2] as Block;
		expect(store.setCollapsed(title, true)).toBe(false);
		expect(store.setCollapsed(paragraph.start, true)).toBe(false);
		expect(store.setCollapsed(999, true)).toBe(false);
		expect(store.collapsedStarts()).toEqual([]);
	});

	it("notifies only when a heading changes state", () => {
		const { ytext, store } = page(TEXT, 1);
		const welcome = startOf(ytext, "Welcome");
		let calls = 0;
		store.subscribe(() => {
			calls += 1;
		});
		expect(store.setCollapsed(welcome, false)).toBe(true);
		expect(calls).toBe(0);
		store.setCollapsed(welcome, true);
		expect(store.setCollapsed(welcome, true)).toBe(true);
		expect(calls).toBe(1);
	});

	it("keeps a collapsed heading through a title edit and a level change", () => {
		const { ytext, store, doc } = page(TEXT, 1);
		const welcome = startOf(ytext, "Welcome");
		store.setCollapsed(welcome, true);
		doc.transact(() => {
			ytext.insert(welcome + "## Welcome".length, " guests");
		});
		expect(store.collapsedStarts()).toEqual([welcome]);
		// `## ` becomes `### `: only the marker changes, so the title keeps its anchors.
		doc.transact(() => {
			ytext.insert(welcome, "#");
		});
		expect(store.collapsedStarts()).toEqual([welcome]);
		expect(store.isCollapsed(welcome)).toBe(true);
	});

	it("moves the state with its heading when headings before it come and go", () => {
		const { ytext, store, doc } = page(TEXT, 1);
		store.setCollapsed(startOf(ytext, "Decisions"), true);
		doc.transact(() => {
			ytext.insert(0, "## Intro\n\nWords\n\n");
		});
		expect(store.collapsedStarts()).toEqual([startOf(ytext, "Decisions")]);
		doc.transact(() => {
			const intro = startOf(ytext, "Intro");
			ytext.delete(intro, startOf(ytext, "Protocol") - intro);
		});
		expect(store.collapsedStarts()).toEqual([startOf(ytext, "Decisions")]);
	});

	it("is dropped when its heading line is deleted", () => {
		const { ytext, store, doc } = page(TEXT, 1);
		const welcome = startOf(ytext, "Welcome");
		store.setCollapsed(welcome, true);
		doc.transact(() => {
			ytext.delete(welcome, startOf(ytext, "Decisions") - welcome);
		});
		expect(store.collapsedStarts()).toEqual([]);
		expect(store.isCollapsed(welcome)).toBe(false);
	});

	it("is dropped when the line stops being a heading", () => {
		const { ytext, store, doc } = page(TEXT, 1);
		const welcome = startOf(ytext, "Welcome");
		store.setCollapsed(welcome, true);
		doc.transact(() => {
			ytext.delete(welcome, 3); // "## " is gone: "Welcome" is a paragraph now
		});
		expect(store.collapsedStarts()).toEqual([]);
	});

	it("starts expanded when a line becomes a heading again", () => {
		const { ytext, store, doc } = page(TEXT, 1);
		const welcome = startOf(ytext, "Welcome");
		store.setCollapsed(welcome, true);
		doc.transact(() => {
			ytext.delete(welcome, 3);
		});
		doc.transact(() => {
			ytext.insert(welcome, "## ");
		});
		expect(store.collapsedStarts()).toEqual([]);
	});

	it("drops one of two collapsed headings that merge into one line", () => {
		const { ytext, store, doc } = page("## One\n\n## Two\n\nBody", 1);
		const one = startOf(ytext, "One");
		const two = startOf(ytext, "Two");
		store.setCollapsed(one, true);
		store.setCollapsed(two, true);
		expect(store.collapsedStarts()).toEqual([one, two]);
		const separator = one + "## One".length;
		doc.transact(() => {
			ytext.delete(separator, two - separator);
		});
		expect(store.collapsedStarts()).toHaveLength(1);
	});

	it("keeps each page's own collapsed headings when the other page edits the text", () => {
		const first = page(TEXT, 1);
		const second = page("", 2);
		sync(first, second);
		first.store.setCollapsed(startOf(first.ytext, "Welcome"), true);
		// The state is local to each page: the other page is still expanded.
		expect(second.store.collapsedStarts()).toEqual([]);
		second.doc.transact(() => {
			second.ytext.insert(0, "Intro\n\n");
		});
		sync(second, first);
		expect(first.store.collapsedStarts()).toEqual([
			startOf(first.ytext, "Welcome"),
		]);
	});

	it("keeps the state when a section is moved in one edit, local or remote", () => {
		const first = page("## One\n\nA\n\n## Two\n\nB\n\n## Three\n\nC", 1);
		const second = page("", 2);
		sync(first, second);
		second.store.setCollapsed(startOf(second.ytext, "Three"), true);
		first.store.setCollapsed(startOf(first.ytext, "One"), true);
		const one = startOf(first.ytext, "One");
		const two = startOf(first.ytext, "Two");
		// Cut "## One" with its body and paste it at the end, in one transaction.
		const piece = first.ytext.toString().slice(one, two);
		first.doc.transact(() => {
			first.ytext.insert(
				first.ytext.toString().length,
				`\n\n${piece.trimEnd()}`,
			);
			first.ytext.delete(one, two - one);
		});
		sync(first, second);
		expect(first.store.collapsedStarts()).toEqual([
			startOf(first.ytext, "One"),
		]);
		expect(second.store.collapsedStarts()).toEqual([
			startOf(second.ytext, "Three"),
		]);
	});

	it("drops the state when the same move is made in separate edits", () => {
		const { ytext, store, doc } = page("## One\n\nA\n\n## Two\n\nB", 1);
		store.setCollapsed(startOf(ytext, "One"), true);
		const one = startOf(ytext, "One");
		const two = startOf(ytext, "Two");
		const piece = ytext.toString().slice(one, two);
		doc.transact(() => {
			ytext.delete(one, two - one);
		});
		doc.transact(() => {
			ytext.insert(ytext.toString().length, `\n\n${piece.trimEnd()}`);
		});
		expect(store.collapsedStarts()).toEqual([]);
	});

	it("inherits the state of a heading deleted and re-inserted in one remote update", () => {
		const first = page("## One\n\nA\n\n## Two\n\nB", 1);
		const remote = page("", 2);
		sync(first, remote);
		remote.store.setCollapsed(startOf(remote.ytext, "One"), true);
		const one = startOf(first.ytext, "One");
		const two = startOf(first.ytext, "Two");
		const piece = first.ytext.toString().slice(one, two);
		first.doc.transact(() => {
			first.ytext.delete(one, two - one);
			first.ytext.insert(
				first.ytext.toString().length,
				`\n\n${piece.trimEnd()}`,
			);
		});
		sync(first, remote);
		expect(remote.store.collapsedStarts()).toEqual([
			startOf(remote.ytext, "One"),
		]);
	});

	it("does not inherit the state from an identical heading that was already in the text", () => {
		const first = page("## One\n\nA\n\n## One\n\nB", 1);
		const remote = page("", 2);
		sync(first, remote);
		const second = remote.ytext.toString().lastIndexOf("## One");
		remote.store.setCollapsed(second, true);
		first.doc.transact(() => {
			first.ytext.delete(second, first.ytext.toString().length - second);
		});
		sync(first, remote);
		expect(remote.store.collapsedStarts()).toEqual([]);
	});

	it("does not notify when every foldable heading is collapsed already", () => {
		const { store } = page(TEXT, 1);
		store.collapseAll();
		let notified = 0;
		store.subscribe(() => {
			notified += 1;
		});
		store.collapseAll();
		expect(notified).toBe(0);
	});

	it("answers from the text when a change arrives before the store has followed it", () => {
		const doc = new Y.Doc();
		const ytext = doc.get(NAME) as Y.Node;
		ytext.insert(0, "## One\n\nA");
		let seen: number[] | undefined;
		// Registered before the store's observer, so it runs first in the same change.
		ytext.observe(() => {
			seen = store.collapsedStarts();
		});
		const store = createFoldStore(ytext);
		store.setCollapsed(0, true);
		doc.transact(() => {
			ytext.delete(0, "## One".length);
		});
		expect(seen).toEqual([]);
	});

	it("collapses every foldable heading and expands them all again", () => {
		const { ytext, store } = page(
			"# Title\n\n## Alpha\n\n### Alpha one\n\n#### Alpha deep\n\n## Beta\n\nText",
			1,
		);
		store.collapseAll();
		expect(store.collapsedStarts()).toEqual(
			["Alpha", "Alpha one", "Alpha deep", "Beta"].map((title) =>
				startOf(ytext, title),
			),
		);
		store.expandAll();
		expect(store.collapsedStarts()).toEqual([]);
	});

	it("collapses the headings that are not collapsed yet and keeps the others", () => {
		const { ytext, store } = page("## A\n\n## B", 1);
		const a = startOf(ytext, "A");
		store.setCollapsed(a, true);
		store.collapseAll();
		expect(store.collapsedStarts()).toEqual([a, startOf(ytext, "B")]);
		store.expandAll();
		store.expandAll();
		expect(store.collapsedStarts()).toEqual([]);
	});

	it("replaces the collapsed headings with exactly the given lines", () => {
		const { ytext, store } = page(TEXT, 1);
		const decisions = startOf(ytext, "Decisions");
		store.setCollapsed(startOf(ytext, "Welcome"), true);
		store.replaceCollapsed([decisions, decisions, 0, 999]);
		expect(store.collapsedStarts()).toEqual([decisions]);
		store.replaceCollapsed([]);
		expect(store.collapsedStarts()).toEqual([]);
	});

	it("stops notifying its listeners after they unsubscribe, and after destroy", () => {
		const { ytext, store, doc } = page(TEXT, 1);
		let calls = 0;
		const unsubscribe = store.subscribe(() => {
			calls += 1;
		});
		store.setCollapsed(startOf(ytext, "Welcome"), true);
		expect(calls).toBe(1);
		expect(store.version).toBeGreaterThan(0);
		unsubscribe();
		store.expandAll();
		expect(calls).toBe(1);
		store.setCollapsed(startOf(ytext, "Welcome"), true);
		store.destroy();
		doc.transact(() => {
			ytext.insert(0, "x");
		});
		expect(store.collapsedStarts()).toEqual([startOf(ytext, "Welcome")]);
	});

	it("does not notify for a text change that leaves the collapsed headings alone", () => {
		const { ytext, store, doc } = page(TEXT, 1);
		store.setCollapsed(startOf(ytext, "Welcome"), true);
		let calls = 0;
		store.subscribe(() => {
			calls += 1;
		});
		doc.transact(() => {
			ytext.insert(ytext.toString().length, "\n\nMore");
		});
		expect(calls).toBe(0);
	});

	it("does not report a heading that an earlier observer's edit has already removed", () => {
		const doc = new Y.Doc();
		const ytext = doc.get(NAME) as Y.Node;
		doc.transact(() => {
			ytext.insert(0, TEXT);
		});
		// This observer is registered before the store, so it runs before the store follows the change.
		const store = createFoldStore(ytext);
		const welcome = startOf(ytext, "Welcome");
		store.setCollapsed(welcome, true);
		const seen: number[][] = [];
		ytext.observe(() => {
			seen.push(store.collapsedStarts());
		});
		doc.transact(() => {
			ytext.delete(welcome, startOf(ytext, "Decisions") - welcome);
		});
		expect(seen).toEqual([[]]);
		expect(store.isCollapsed(welcome)).toBe(false);
	});
});

/** One step of a random history of two synced pages. */
type Step =
	| { kind: "paragraph"; at: number }
	| { kind: "new-heading"; at: number }
	| { kind: "delete-paragraph"; pick: number }
	| { kind: "toggle"; pick: number; side: 0 | 1 }
	| { kind: "retitle"; pick: number }
	| { kind: "relevel"; pick: number; up: boolean }
	| { kind: "delete-heading"; pick: number }
	| { kind: "move-section"; pick: number; at: number };

const stepArb: fc.Arbitrary<Step> = fc.oneof(
	fc.record({ kind: fc.constant("paragraph" as const), at: fc.nat(50) }),
	fc.record({ kind: fc.constant("new-heading" as const), at: fc.nat(50) }),
	fc.record({
		kind: fc.constant("delete-paragraph" as const),
		pick: fc.nat(50),
	}),
	fc.record({
		kind: fc.constant("toggle" as const),
		pick: fc.nat(50),
		side: fc.constantFrom(0 as const, 1 as const),
	}),
	fc.record({ kind: fc.constant("retitle" as const), pick: fc.nat(50) }),
	fc.record({
		kind: fc.constant("relevel" as const),
		pick: fc.nat(50),
		up: fc.boolean(),
	}),
	fc.record({ kind: fc.constant("delete-heading" as const), pick: fc.nat(50) }),
	fc.record({
		kind: fc.constant("move-section" as const),
		pick: fc.nat(50),
		at: fc.nat(50),
	}),
);

/** The headings of a text by their `S<id>` title: their start and level. */
function headingsById(
	ytext: Y.Node,
): Map<number, { start: number; level: number }> {
	const text = ytext.toString();
	const headings = new Map<number, { start: number; level: number }>();
	for (const block of blocksIn(ytext)) {
		const level = headingLevel(block);
		const match = /^#+ S(\d+)/.exec(text.slice(block.start, block.end));
		if (level !== undefined && match?.[1] !== undefined) {
			headings.set(Number(match[1]), { start: block.start, level });
		}
	}
	return headings;
}

/**
 * Runs a random history on two synced pages: paragraphs, new headings, deleted paragraphs, retitled and
 * relevelled headings, deleted and moved sections, and toggles on either page. After each step each page
 * reports exactly the headings its own model says are collapsed, and both pages hold the same text.
 */
function runHistory(steps: readonly Step[]): void {
	const first = page("## S0 Start\n\nText\n\n## S1 Next\n\nMore", 1);
	const second = page("", 2);
	sync(first, second);
	const pages = [first, second] as const;
	const collapsed = [new Set<number>(), new Set<number>()] as const;
	let nextId = 2;
	let nextParagraph = 0;

	const expectAgreement = () => {
		pages.forEach((side, index) => {
			const headings = headingsById(side.ytext);
			const expected = [...(collapsed[index] ?? [])]
				.map((id) => headings.get(id)?.start)
				.filter((start): start is number => start !== undefined)
				.sort((a, b) => a - b);
			expect(side.store.collapsedStarts()).toEqual(expected);
		});
		expect(first.ytext.toString()).toBe(second.ytext.toString());
	};

	for (const step of steps) {
		const source = step.kind === "toggle" ? pages[step.side] : first;
		const target = source === first ? second : first;
		const { ytext, doc } = source;
		const blocks = blocksIn(ytext);
		const headings = [...headingsById(ytext).entries()].sort(
			(a, b) => a[1].start - b[1].start,
		);
		const paragraphs = blocks.flatMap((block, index) =>
			headingLevel(block) === undefined ? [index] : [],
		);
		const pickHeading = (pick: number) =>
			headings.length === 0 ? undefined : headings[pick % headings.length];

		switch (step.kind) {
			case "paragraph": {
				nextParagraph += 1;
				const block = blocks[step.at % (blocks.length + 1)];
				doc.transact(() => {
					if (block === undefined) {
						ytext.insert(ytext.toString().length, `\n\nPara ${nextParagraph}`);
					} else {
						ytext.insert(block.start, `Para ${nextParagraph}\n\n`);
					}
				});
				break;
			}
			case "new-heading": {
				// A heading added later starts expanded, on either page.
				const line = `## S${nextId} New`;
				nextId += 1;
				const block = blocks[step.at % (blocks.length + 1)];
				doc.transact(() => {
					if (block === undefined) {
						ytext.insert(ytext.toString().length, `\n\n${line}`);
					} else {
						ytext.insert(block.start, `${line}\n\n`);
					}
				});
				break;
			}
			case "delete-paragraph": {
				const index = paragraphs[step.pick % paragraphs.length];
				const block = index === undefined ? undefined : blocks[index];
				if (index !== undefined && block !== undefined) {
					const next = blocks[index + 1];
					const previous = blocks[index - 1];
					doc.transact(() => {
						if (next !== undefined) {
							ytext.delete(block.start, next.start - block.start);
						} else if (previous !== undefined) {
							ytext.delete(previous.end, block.end - previous.end);
						} else {
							ytext.delete(block.start, block.end - block.start);
						}
					});
				}
				break;
			}
			case "toggle": {
				const picked = pickHeading(step.pick);
				if (picked !== undefined) {
					const [id, { start }] = picked;
					const set = collapsed[step.side];
					if (set.has(id)) {
						set.delete(id);
					} else {
						set.add(id);
					}
					source.store.setCollapsed(start, set.has(id));
				}
				break;
			}
			case "retitle": {
				const picked = pickHeading(step.pick);
				const block =
					picked === undefined
						? undefined
						: blocks.find((candidate) => candidate.start === picked[1].start);
				if (block !== undefined) {
					doc.transact(() => {
						ytext.insert(block.end, "+");
					});
				}
				break;
			}
			case "relevel": {
				const picked = pickHeading(step.pick);
				if (picked !== undefined) {
					const { start, level } = picked[1];
					doc.transact(() => {
						if (step.up && level < 4) {
							ytext.insert(start, "#");
						} else if (!step.up && level > 2) {
							ytext.delete(start, 1);
						}
					});
				}
				break;
			}
			case "delete-heading": {
				const picked = pickHeading(step.pick);
				const index =
					picked === undefined
						? -1
						: blocks.findIndex(
								(candidate) => candidate.start === picked[1].start,
							);
				const block = blocks[index];
				if (picked !== undefined && block !== undefined) {
					const end = blocks[index + 1]?.start ?? ytext.toString().length;
					doc.transact(() => {
						ytext.delete(block.start, end - block.start);
					});
					for (const set of collapsed) {
						set.delete(picked[0]);
					}
				}
				break;
			}
			case "move-section": {
				const picked = pickHeading(step.pick);
				const index =
					picked === undefined
						? -1
						: blocks.findIndex(
								(candidate) => candidate.start === picked[1].start,
							);
				const next = index < 0 ? undefined : blocks[sectionEnd(blocks, index)];
				// The last section has no separator after it to cut with it: it stays where it is.
				if (index >= 0 && next !== undefined) {
					const cut = blocks[index]?.start ?? 0;
					const piece = ytext.toString().slice(cut, next.start);
					const targets = blocks
						.map((block) => block.start)
						.filter((start) => start < cut || start > next.start);
					const target = targets[step.at % Math.max(targets.length, 1)];
					if (target !== undefined) {
						doc.transact(() => {
							if (target < cut) {
								ytext.insert(target, piece);
								ytext.delete(cut + piece.length, piece.length);
							} else {
								ytext.delete(cut, piece.length);
								ytext.insert(target - piece.length, piece);
							}
						});
					}
				}
				break;
			}
		}
		sync(source, target);
		expectAgreement();
	}
}

describe("the fold store under random edits", () => {
	it("keeps each page's collapsed headings through edits, moves and remote changes", async () => {
		await fc.assert(
			fc.property(fc.array(stepArb, { maxLength: 30 }), (steps) => {
				runHistory(steps);
			}),
			{ seed: 20261211, numRuns: 150 },
		);
	});
});
