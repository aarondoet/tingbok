import * as Y from "@y/y";
import { Awareness } from "@y/protocols/awareness";
import type { Node as ProseNode, NodeType } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { DecorationSet, EditorView, type NodeView } from "@tiptap/pm/view";
import { describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { m } from "#lib/i18n/generated/messages.js";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import type { FoldControls } from "./folding.ts";
import {
	PROTOCOL_FRONT_MATTER,
	typeNodeName,
	visualSchemaFor,
} from "../bridge/schema.ts";
import VisualEditor from "./VisualEditor.svelte";
import {
	type NodeViewActions,
	nodeViewsFor,
	withNodeViews,
} from "./nodeviews.ts";

useLocale("en");

/** Fold controls of a page that has no collapsed headings. */
const noFold: FoldControls = {
	isCollapsed: () => undefined,
	sectionId: () => undefined,
	summaryId: () => "",
	setCollapsed: () => {},
	subscribe: () => () => {},
};

const registry = createSyntaxRegistry([
	{
		pluginId: "test:todos",
		contribution: {
			lang: "todo",
			bare: "markdown",
			body: "markdown",
			schema: v.object({
				status: v.optional(v.picklist(["open", "done"]), "open"),
				urgent: v.optional(v.boolean()),
				points: v.optional(v.number()),
				note: v.optional(v.string()),
				remind: v.optional(v.string()),
			}),
		},
	},
	{
		pluginId: "test:motions",
		contribution: {
			lang: "motion",
			bare: "markdown",
			body: "markdown",
			schema: v.object({}),
		},
	},
	{
		pluginId: "test:inline",
		contribution: {
			bare: "markdown",
			body: "markdown",
			schema: v.object({}),
		},
	},
]);

const user = { name: "Ada", color: "#2563eb" };

/** Renders the editor on a text, with its protocol and awareness. */
async function mount(text: string) {
	const doc = new Y.Doc();
	const ytext = doc.get("source") as Y.Node;
	ytext.insert(0, text);
	const awareness = new Awareness(doc);
	const screen = await render(VisualEditor, {
		ytext,
		awareness,
		registry,
		user,
		locale: "en",
		timeZone: "UTC",
	});
	return { ytext, container: screen.container as HTMLElement };
}

/** Waits for the view to take the latest state. */
async function settle(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 30));
}

/** The control of a field of the block type's form. */
function field<T extends HTMLElement>(container: HTMLElement, key: string): T {
	const found = container.querySelector<T>(`[data-key="${key}"]`);
	if (found === null) throw new Error(`no field ${key}`);
	return found;
}

/** Fires a change on a form control, as the user's edit does. */
function change(input: HTMLElement): void {
	input.dispatchEvent(new Event("change"));
}

describe("block type form", () => {
	const todo =
		"```todo\n---\nstatus: done\nurgent: true\npoints: 3\nnote: Hi\n---\nSend minutes\n```";

	it("shows one control per field with the front matter's values, and the body", async () => {
		const { container } = await mount(todo);
		await settle();
		expect(field<HTMLSelectElement>(container, "status").value).toBe("done");
		expect(field<HTMLInputElement>(container, "urgent").checked).toBe(true);
		expect(field<HTMLInputElement>(container, "points").value).toBe("3");
		expect(field<HTMLInputElement>(container, "note").value).toBe("Hi");
		expect(container.querySelector(".visual-type-body")?.textContent).toContain(
			"Send minutes",
		);
		await expectNoAxeViolations(container);
	});

	it("writes a changed choice into the front matter and keeps the other fields", async () => {
		const { container, ytext } = await mount(todo);
		await settle();
		const status = field<HTMLSelectElement>(container, "status");
		status.value = "open";
		change(status);
		await settle();
		expect(ytext.toString()).toContain("status: open");
		expect(ytext.toString()).toContain("points: 3");
	});

	it("writes a checkbox, a text field, and drops a number field that is cleared", async () => {
		const { container, ytext } = await mount(todo);
		await settle();
		const urgent = field<HTMLInputElement>(container, "urgent");
		urgent.checked = false;
		change(urgent);
		await settle();
		expect(ytext.toString()).toContain("urgent: false");
		const note = field<HTMLInputElement>(container, "note");
		note.value = "Bye";
		change(note);
		await settle();
		expect(ytext.toString()).toContain("note: Bye");
		const points = field<HTMLInputElement>(container, "points");
		points.value = "4";
		change(points);
		await settle();
		expect(ytext.toString()).toContain("points: 4");
		points.value = "";
		change(points);
		await settle();
		expect(ytext.toString()).not.toContain("points:");
	});

	it("drops the front matter when its last field is cleared", async () => {
		const { container, ytext } = await mount(
			"```todo\n---\npoints: 3\n---\nBody\n```",
		);
		await settle();
		const points = field<HTMLInputElement>(container, "points");
		points.value = "";
		change(points);
		await settle();
		expect(ytext.toString()).toBe("```todo\nBody\n```\n");
	});

	it("shows a change of the text in the form, except in the field that has the focus", async () => {
		const { container, ytext } = await mount(todo);
		await settle();
		// One transaction, so the block is updated in place rather than rebuilt (which would drop the focus).
		const replace = (text: string) => {
			ytext.doc?.transact(() => {
				ytext.delete(0, ytext.length);
				ytext.insert(0, text);
			});
		};
		replace(todo.replace("status: done", "status: open"));
		await settle();
		expect(field<HTMLSelectElement>(container, "status").value).toBe("open");
		const status = field<HTMLSelectElement>(container, "status");
		status.focus();
		replace(todo.replace("status: done", "status: done"));
		await settle();
		expect(field<HTMLSelectElement>(container, "status").value).toBe("open");
	});

	it("says that a block with no fields has none", async () => {
		const { container } = await mount("```motion\n```");
		await settle();
		expect(container.querySelector(".visual-form-empty")?.textContent).toBe(
			m.visual_editor_no_fields(),
		);
	});

	it("labels a block that is not a registered type as a raw block", async () => {
		const { container } = await mount("- item");
		await settle();
		expect(container.querySelector(".visual-raw-label")?.textContent).toBe(
			m.visual_editor_raw(),
		);
	});

	it("shows the public title of an internal heading that has one, and a heading's agenda controls", async () => {
		const { container } = await mount(
			'## Budget {internal title="Money"}\n\nBody\n\n## Plain {title="Not shown"}',
		);
		await settle();
		const chips = container.querySelectorAll<HTMLElement>(".visual-chip-title");
		expect(chips[0]?.hidden).toBe(false);
		expect(chips[0]?.textContent).toBe(
			m.visual_editor_public_title({ title: "Money" }),
		);
		expect(chips[1]?.hidden).toBe(true);
	});

	it("moves an agenda item to the place where another item is dropped", async () => {
		const { container, ytext } = await mount("## One\n\nA\n\n## Two\n\nB\n");
		await settle();
		const [one, two] = Array.from(
			container.querySelectorAll<HTMLElement>(".visual-heading"),
		);
		const data = new DataTransfer();
		two
			?.querySelector<HTMLElement>(".visual-drag")
			?.dispatchEvent(
				new DragEvent("dragstart", { bubbles: true, dataTransfer: data }),
			);
		one?.dispatchEvent(
			new DragEvent("dragover", {
				bubbles: true,
				cancelable: true,
				dataTransfer: data,
			}),
		);
		one?.dispatchEvent(
			new DragEvent("drop", {
				bubbles: true,
				cancelable: true,
				dataTransfer: data,
			}),
		);
		await settle();
		expect(ytext.toString()).toBe("## Two\n\nB\n\n## One\n\nA\n");
	});

	it("does nothing when an agenda item is dropped on its own place", async () => {
		const { container, ytext } = await mount("## One\n\nA\n\n## Two\n\nB\n");
		await settle();
		const [, two] = Array.from(
			container.querySelectorAll<HTMLElement>(".visual-heading"),
		);
		const data = new DataTransfer();
		two
			?.querySelector<HTMLElement>(".visual-drag")
			?.dispatchEvent(
				new DragEvent("dragstart", { bubbles: true, dataTransfer: data }),
			);
		two?.dispatchEvent(
			new DragEvent("drop", {
				bubbles: true,
				cancelable: true,
				dataTransfer: data,
			}),
		);
		await settle();
		expect(ytext.toString()).toBe("## One\n\nA\n\n## Two\n\nB\n");
		expect(
			container.querySelector('[role="status"]')?.textContent,
		).not.toContain(m.visual_editor_moved({ position: 2 }));
	});

	it("ignores a drop that carries no agenda item", async () => {
		const { container, ytext } = await mount("## One\n\nA\n\n## Two\n\nB\n");
		await settle();
		const one = container.querySelector<HTMLElement>(".visual-heading");
		one?.dispatchEvent(
			new DragEvent("drop", { bubbles: true, cancelable: true }),
		);
		await settle();
		expect(ytext.toString()).toBe("## One\n\nA\n\n## Two\n\nB\n");
	});
});

/** The front-matter writes the views ask for: index, expected text, key and value, in order. */
let writes: unknown[][] = [];

/** Records a front-matter write; the bridge would turn it into a structured edit. */
function recordWrite(...args: unknown[]): void {
	writes.push(args);
}

/** The schema's node type of a name. */
function nodeType(name: string): NodeType {
	const type = visualSchemaFor(registry).schema.nodes[name];
	if (type === undefined) throw new Error(`no node type ${name}`);
	return type;
}

/** A node view of a registered node type, built as the editor builds it. */
function viewOf(
	name: string,
	protocolSchema?: v.GenericSchema,
	fieldWidget?: NodeViewActions["fieldWidget"],
) {
	const views = nodeViewsFor({
		...(fieldWidget === undefined ? {} : { fieldWidget }),
		registry,
		moveAgendaItem: () => {},
		editFrontMatter: recordWrite,
		fold: noFold,
		protocolSchema,
	});
	const factory = views[name];
	if (factory === undefined) throw new Error(`no node view ${name}`);
	return factory;
}

/** A real editor view on a document, for the views that read it. */
function editorOn(
	doc: ProseNode,
	moveAgendaItem: (index: number, to: number) => void = () => {},
): EditorView {
	const host = document.createElement("div");
	document.body.append(host);
	return new EditorView(host, {
		state: EditorState.create({ doc }),
		nodeViews: nodeViewsFor({
			registry,
			moveAgendaItem,
			editFrontMatter: recordWrite,
			fold: noFold,
		}),
	});
}

describe("node views built directly", () => {
	const noView = {} as EditorView;
	const none = () => undefined;

	it("keeps a paragraph's view to paragraphs, and shows its internal mark", () => {
		const paragraph = nodeType("paragraph").create(
			null,
			visualSchemaFor(registry).schema.text("x"),
		);
		const view = viewOf("paragraph")(paragraph, noView, none) as NodeView;
		expect(
			view.update?.(nodeType("rawBlock").create(null), [], DecorationSet.empty),
		).toBe(false);
		expect(
			view.update?.(
				nodeType("paragraph").create({ internal: true }),
				[],
				DecorationSet.empty,
			),
		).toBe(true);
		expect(view.dom.dataset.internal).toBe("true");
	});

	it("ignores a fold toggle click on a heading that is not in the document", () => {
		const calls: number[] = [];
		const views = nodeViewsFor({
			registry,
			moveAgendaItem: () => {},
			editFrontMatter: recordWrite,
			fold: {
				...noFold,
				setCollapsed: (index) => {
					calls.push(index);
				},
			},
		});
		const view = views.heading?.(
			nodeType("heading").create({ level: 2 }),
			noView,
			none,
		) as NodeView;
		view.dom.querySelector<HTMLElement>(".visual-fold-toggle")?.click();
		expect(calls).toEqual([]);
	});

	it("keeps a heading's view to its level, and keeps its controls out of the text", () => {
		const heading = nodeType("heading").create({ level: 2 });
		const view = viewOf("heading")(heading, noView, none) as NodeView;
		expect(
			view.dom.querySelector<HTMLElement>(".visual-agenda-controls")?.hidden,
		).toBe(true);
		expect(
			view.update?.(
				nodeType("heading").create({ level: 3 }),
				[],
				DecorationSet.empty,
			),
		).toBe(false);
		expect(
			view.update?.(
				nodeType("heading").create({
					level: 2,
					own: true,
					publicTitle: "Public",
				}),
				[],
				DecorationSet.empty,
			),
		).toBe(true);
		expect(view.dom.querySelector(".visual-chip-title")?.textContent).toBe(
			m.visual_editor_public_title({ title: "Public" }),
		);
		const control = view.dom.querySelector<HTMLElement>(".visual-move");
		expect(view.stopEvent?.({ target: control } as unknown as Event)).toBe(
			true,
		);
		expect(
			view.stopEvent?.({ target: document.body } as unknown as Event),
		).toBe(false);
		expect(view.ignoreMutation?.({ target: view.contentDOM } as never)).toBe(
			false,
		);
		expect(view.ignoreMutation?.({ target: view.dom } as never)).toBe(true);
	});

	it("gives a block type's view its form, and updates the form to the new front matter", () => {
		const node = nodeType(typeNodeName("todo")).create(
			{ frontMatter: "status: open\n" },
			visualSchemaFor(registry).schema.text("Body"),
		);
		const view = viewOf(typeNodeName("todo"))(node, noView, none) as NodeView;
		const status = view.dom.querySelector<HTMLSelectElement>(
			'[data-key="status"]',
		);
		expect(status?.value).toBe("open");
		expect(
			view.update?.(
				nodeType(typeNodeName("todo")).create({
					frontMatter: "status: done\n",
				}),
				[],
				DecorationSet.empty,
			),
		).toBe(true);
		expect(status?.value).toBe("done");
		expect(
			view.update?.(
				nodeType("paragraph").create(null),
				[],
				DecorationSet.empty,
			),
		).toBe(false);
		expect(view.stopEvent?.({ target: status } as unknown as Event)).toBe(true);
		expect(
			view.stopEvent?.({ target: document.body } as unknown as Event),
		).toBe(false);
		expect(view.ignoreMutation?.({ target: view.contentDOM } as never)).toBe(
			false,
		);
		expect(view.ignoreMutation?.({ target: view.dom } as never)).toBe(true);
	});

	it("writes a change of a block's form as a structured edit of its front matter", () => {
		writes = [];
		const node = nodeType(typeNodeName("todo")).create(
			{ frontMatter: "status: open\n" },
			visualSchemaFor(registry).schema.text("Body"),
		);
		const view = editorOn(nodeType("doc").create(null, [node]));
		const nodeView = viewOf(typeNodeName("todo"))(
			node,
			view,
			() => 0,
		) as NodeView;
		const status = nodeView.dom.querySelector<HTMLSelectElement>(
			'[data-key="status"]',
		);
		if (status === null) throw new Error("no status");
		status.value = "done";
		change(status);
		expect(writes).toEqual([[0, "status: open\n", "status", "done"]]);
		view.destroy();
	});

	it("lets a plugin give a field of a block type its own control", () => {
		writes = [];
		const node = nodeType(typeNodeName("todo")).create(
			{ frontMatter: "remind: +10h\n" },
			visualSchemaFor(registry).schema.text("Body"),
		);
		const view = editorOn(nodeType("doc").create(null, [node]));
		const destroy = vi.fn();
		const asked: string[] = [];
		const nodeView = viewOf(typeNodeName("todo"), undefined, (lang, key) => {
			asked.push(`${lang}.${key}`);
			return key === "remind"
				? (target, field) => {
						target.textContent = String(field.value);
						field.onchange("2026-05-01 10:00");
						return { show: () => {}, destroy };
					}
				: undefined;
		})(node, view, () => 0) as NodeView;
		expect(asked).toContain("todo.status");
		expect(
			nodeView.dom.querySelector(".visual-field-widget")!.textContent,
		).toBe("+10h");
		expect(writes).toEqual([
			[0, "remind: +10h\n", "remind", "2026-05-01 10:00"],
		]);
		nodeView.destroy!();
		expect(destroy).toHaveBeenCalledTimes(1);
		view.destroy();
	});

	it("shows a plugin's view of a block type, and the form when that view fails", () => {
		const host = { [typeNodeName("todo")]: viewOf(typeNodeName("todo")) };
		const dom = document.createElement("div");
		const failed = vi.fn();
		const node = nodeType(typeNodeName("todo")).create({ frontMatter: "" });
		const args = [node, noView, none, [], DecorationSet.empty] as never;
		const show = (own: () => NodeView) => {
			const views = withNodeViews(host, { todo: own, unknown: own }, failed);
			expect(Object.keys(views)).toEqual([typeNodeName("todo")]);
			return (views[typeNodeName("todo")] as (...all: unknown[]) => NodeView)(
				...(args as unknown[]),
			);
		};
		expect(show(() => ({ dom })).dom).toBe(dom);
		expect(failed).not.toHaveBeenCalled();
		const error = new Error("no");
		const fallback = show(() => {
			throw error;
		});
		expect(
			(fallback.dom as HTMLElement).querySelector(".visual-form"),
		).not.toBeNull();
		expect(failed).toHaveBeenCalledWith(error);
	});

	it("gives the protocol's front matter a form of its schema, and writes a change of it", () => {
		writes = [];
		const schema = v.object({
			title: v.pipe(v.string(), v.minLength(1)),
			room: v.optional(v.picklist(["A", "B"])),
		});
		const node = nodeType(PROTOCOL_FRONT_MATTER).create({
			frontMatter: "title: Annual",
		});
		const view = editorOn(nodeType("doc").create(null, [node]));
		const nodeView = viewOf(PROTOCOL_FRONT_MATTER, schema)(
			node,
			view,
			() => 0,
		) as NodeView;
		const title =
			nodeView.dom.querySelector<HTMLInputElement>('[data-key="title"]');
		if (title === null) throw new Error("no title");
		expect(title.value).toBe("Annual");
		expect(title.required).toBe(true);
		expect(nodeView.dom.querySelector(".visual-field-required")).not.toBeNull();
		title.value = "Budget";
		change(title);
		expect(writes).toEqual([[0, "title: Annual", "title", "Budget"]]);
		expect(nodeView.update?.(node, [], DecorationSet.empty)).toBe(true);
		view.destroy();
	});

	it("gives the protocol's front matter an empty form without a schema", () => {
		const node = nodeType(PROTOCOL_FRONT_MATTER).create({
			frontMatter: "title: Annual",
		});
		const nodeView = viewOf(PROTOCOL_FRONT_MATTER)(
			node,
			noView,
			none,
		) as NodeView;
		expect(nodeView.dom.querySelector(".visual-form-empty")).not.toBeNull();
		expect(nodeView.dom.querySelectorAll("[data-key]").length).toBe(0);
	});

	it("ignores a form change when the position of its block is not known", () => {
		const node = nodeType(typeNodeName("todo")).create(
			{ frontMatter: "status: open\n" },
			visualSchemaFor(registry).schema.text("Body"),
		);
		const doc = nodeType("doc").create(null, [node]);
		const view = editorOn(doc);
		const nodeView = viewOf(typeNodeName("todo"))(
			node,
			view,
			() => undefined,
		) as NodeView;
		const status = nodeView.dom.querySelector<HTMLSelectElement>(
			'[data-key="status"]',
		);
		if (status === null) throw new Error("no status");
		status.value = "done";
		change(status);
		expect(view.state.doc.eq(doc)).toBe(true);
		view.destroy();
	});

	it("reads a front matter that is not a mapping as no values", () => {
		for (const frontMatter of ["[unclosed", "- item", "", null]) {
			const node = nodeType(typeNodeName("todo")).create({ frontMatter }, []);
			const view = viewOf(typeNodeName("todo"))(node, noView, none) as NodeView;
			view.update?.(node, [], DecorationSet.empty);
			expect(
				view.dom.querySelector<HTMLSelectElement>('[data-key="status"]')?.value,
			).toBe("");
		}
	});

	it("keeps a raw block's view to raw blocks", () => {
		const raw = nodeType("rawBlock").create(null);
		const view = viewOf("rawBlock")(raw, noView, none) as NodeView;
		expect(
			view.update?.(
				nodeType("paragraph").create(null),
				[],
				DecorationSet.empty,
			),
		).toBe(false);
		expect(view.dom.querySelector(".visual-raw-label")?.textContent).toBe(
			m.visual_editor_raw(),
		);
	});

	it("moves an agenda item from its view only while the item has a position, and reads its drag only then", () => {
		const schema = visualSchemaFor(registry).schema;
		const doc = nodeType("doc").create(null, [
			nodeType("heading").create({ level: 2 }, schema.text("One")),
			nodeType("heading").create({ level: 2 }, schema.text("Two")),
		]);
		const moved: Array<[number, number]> = [];
		const view = editorOn(doc);
		let position: number | undefined = 0;
		const factory = nodeViewsFor({
			registry,
			moveAgendaItem: (index, to) => moved.push([index, to]),
			editFrontMatter: recordWrite,
			fold: noFold,
		}).heading;
		const item = factory?.(doc.child(0), view, () => position) as NodeView;
		const down = item.dom.querySelector<HTMLButtonElement>(
			".visual-move:last-of-type",
		);
		down?.click();
		expect(moved).toEqual([[0, 1]]);
		position = undefined;
		down?.click();
		expect(moved).toEqual([[0, 1]]);
		const handle = item.dom.querySelector<HTMLElement>(".visual-drag");
		const data = new DataTransfer();
		handle?.dispatchEvent(new DragEvent("dragstart", { dataTransfer: data }));
		expect(data.getData("text/plain")).toBe("");
		position = 0;
		handle?.dispatchEvent(new DragEvent("dragstart", { dataTransfer: data }));
		expect(data.getData("text/plain")).toBe("0");
		view.destroy();
	});

	it("disables the drag handle and the move buttons of an agenda item while the agenda is locked", () => {
		const schema = visualSchemaFor(registry).schema;
		const doc = nodeType("doc").create(null, [
			nodeType("heading").create({ level: 2 }, schema.text("One")),
			nodeType("heading").create({ level: 2 }, schema.text("Two")),
		]);
		const view = editorOn(doc);
		const factory = nodeViewsFor({
			registry,
			moveAgendaItem: () => {},
			editFrontMatter: recordWrite,
			fold: noFold,
			structureLocked: () => true,
		}).heading;
		const item = factory?.(doc.child(1), view, () => 1) as NodeView;
		for (const control of item.dom.querySelectorAll<HTMLButtonElement>(
			".visual-drag, .visual-move",
		)) {
			expect(control.disabled).toBe(true);
		}
		view.destroy();
	});

	it("disables the move controls of an open agenda item when the lock changes, and unsubscribes when it is destroyed", () => {
		const schema = visualSchemaFor(registry).schema;
		const doc = nodeType("doc").create(null, [
			nodeType("heading").create({ level: 2 }, schema.text("One")),
			nodeType("heading").create({ level: 2 }, schema.text("Two")),
		]);
		const view = editorOn(doc);
		let locked = false;
		let listener: (() => void) | undefined;
		const factory = nodeViewsFor({
			registry,
			moveAgendaItem: () => {},
			editFrontMatter: recordWrite,
			fold: noFold,
			structureLocked: () => locked,
			subscribeLock: (next) => {
				listener = next;
				return () => {
					listener = undefined;
				};
			},
		}).heading;
		const item = factory?.(doc.child(0), view, () => 0) as NodeView;
		const handle = item.dom.querySelector<HTMLButtonElement>(".visual-drag");
		const up = item.dom.querySelector<HTMLButtonElement>(".visual-move");
		expect(handle?.disabled).toBe(false);
		expect(up?.disabled).toBe(true);

		// The lock is set while the item is open: the next reading disables its handle.
		locked = true;
		listener?.();
		expect(handle?.disabled).toBe(true);

		item.destroy?.();
		expect(listener).toBeUndefined();
		view.destroy();
	});

	it("leaves the controls alone when the lock changes after the item is removed, or has no node at its position", () => {
		const schema = visualSchemaFor(registry).schema;
		const doc = nodeType("doc").create(null, [
			nodeType("heading").create({ level: 2 }, schema.text("One")),
		]);
		const view = editorOn(doc);
		let listener: (() => void) | undefined;
		let position: number | undefined = 0;
		let locked = false;
		const factory = nodeViewsFor({
			registry,
			moveAgendaItem: () => {},
			editFrontMatter: recordWrite,
			fold: noFold,
			structureLocked: () => locked,
			subscribeLock: (next) => {
				listener = next;
				return () => {};
			},
		}).heading;
		const item = factory?.(doc.child(0), view, () => position) as NodeView;
		const handle = item.dom.querySelector<HTMLButtonElement>(".visual-drag");

		// Removed from the document: its position is gone, so the change is not read.
		position = undefined;
		locked = true;
		listener?.();
		expect(handle?.disabled).toBe(false);

		// A position with no node there: the view keeps the node it was given.
		position = doc.content.size;
		listener?.();
		expect(handle?.disabled).toBe(true);
		view.destroy();
	});

	it("gives a view to each registered block type, and to no registration without one", () => {
		const views = nodeViewsFor({
			registry,
			moveAgendaItem: () => {},
			editFrontMatter: recordWrite,
			fold: noFold,
		});
		expect(
			Object.keys(views)
				.filter((name) => name.startsWith("block:"))
				.sort(),
		).toEqual(["block:motion", "block:todo"]);
	});
});
