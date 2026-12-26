/*
 * The default node views of the visual editor: the DOM ProseMirror shows for each kind of
 * block. A block is its text, with a chip and a tint when it is inside an internal part (the state is
 * the chip's text and an icon, never the tint alone). An agenda item (level-2 heading) has move
 * buttons and a drag handle. A block of a registered type has a form for its front matter, generated
 * from the type's schema, and its body as the editable text.
 *
 * The views touch the document only through ProseMirror transactions; the bridge writes them.
 */
import type { Node as ProseNode } from "@tiptap/pm/model";
import type {
	EditorView,
	NodeView,
	NodeViewConstructor,
} from "@tiptap/pm/view";
import type { MountWidget } from "./field-widget.svelte.ts";
import type { GenericSchema } from "valibot";
import { m } from "#lib/i18n/generated/messages.js";
import { type FormField, formFieldsOf } from "#lib/syntax/frontmatter-edit.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { PROTOCOL_FRONT_MATTER, typeNodeName } from "../bridge/schema.ts";
import { agendaCount, agendaPositionAt } from "./positions.ts";
import type { FoldControls } from "./folding.ts";
import {
	type WriteFrontMatter,
	frontMatterForm,
	frontMatterOf,
	protocolFrontMatterView,
	writeFrontMatterKey,
} from "./front-matter-form.ts";

/** A node view factory of one node type. */
export type NodeViewFactory = (
	node: ProseNode,
	view: EditorView,
	getPos: () => number | undefined,
) => NodeView;

/** Node views by a name: the node type's in the editor, the block type's `lang` in an extension. */
export type NodeViews = Readonly<Record<string, NodeViewConstructor>>;

/** What a node view calls the editor for: an agenda item moved to a position. */
export interface NodeViewActions {
	/** Moves the agenda item at a block index to an agenda position. */
	moveAgendaItem(index: number, to: number, button?: "up" | "down"): void;
	/** The registry, for the schemas of the block types. */
	readonly registry: SyntaxRegistry;
	/** The fold state of the page: the toggles of the headings. */
	readonly fold: FoldControls;
	/** Writes one key of a front matter through the structured-edit path (ADR 0052). */
	editFrontMatter: WriteFrontMatter;
	/** The plugin's control of a field in the form of a block type, if one has any. */
	fieldWidget?(lang: string, key: string): MountWidget | undefined;
	/** The schema of the protocol's own front matter; without one its form has no fields. */
	readonly protocolSchema?: GenericSchema;
	/** Whether the agenda's order is locked for this user: its move controls are then disabled. */
	structureLocked?(): boolean;
	/**
	 * Calls `listener` when the agenda lock changes: a node view is not updated for a change of the
	 * lock alone, so the move controls read it again then. Returns the unsubscribe.
	 */
	subscribeLock?(listener: () => void): () => void;
}

const LOCK = `<svg class="visual-lock" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path fill="currentColor" d="M4 7V5a4 4 0 0 1 8 0v2h1v7H3V7h1Zm2 0h4V5a2 2 0 0 0-4 0v2Z"/></svg>`;

/** An element with classes and optional text. */
function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className?: string,
	text?: string,
): HTMLElementTagNameMap[K] {
	const element = document.createElement(tag);
	if (className !== undefined) {
		element.className = className;
	}
	if (text !== undefined) {
		element.textContent = text;
	}
	return element;
}

/**
 * Takes the parts of a node view that are not its text out of the editable text. Otherwise the arrow keys
 * move the caret into them, where typing does nothing and the way on is lost.
 */
function notText(...elements: HTMLElement[]): void {
	for (const element of elements) {
		element.contentEditable = "false";
	}
}

/** The chip that says a block is internal, with its lock icon. */
export function internalChip(): HTMLElement {
	const chip = el("span", "visual-chip visual-chip-internal");
	chip.innerHTML = LOCK;
	chip.append(m.visual_editor_internal_chip());
	notText(chip);
	return chip;
}

/** Marks a node view's DOM as internal, and shows or hides its chip. */
function applyMarks(
	dom: HTMLElement,
	chip: HTMLElement,
	node: ProseNode,
): void {
	const internal = node.attrs.internal === true;
	dom.classList.toggle("visual-internal", internal);
	dom.dataset.internal = String(internal);
	chip.hidden = !internal;
}

/** A node view of a block: its wrapper, the text it shows, and the chips of its marks. */
function blockView(
	node: ProseNode,
	tag: string,
	className: string,
	extra?: HTMLElement,
): { dom: HTMLElement; contentDOM: HTMLElement; chip: HTMLElement } {
	const dom = el("div", `visual-block ${className}`);
	const chip = internalChip();
	dom.append(chip);
	if (extra !== undefined) {
		dom.append(extra);
	}
	const contentDOM = el(tag as "p");
	dom.append(contentDOM);
	applyMarks(dom, chip, node);
	return { dom, contentDOM, chip };
}

/** The node views of the visual editor, keyed by node type name. */
export function nodeViewsFor(
	actions: NodeViewActions,
): Record<
	string,
	(
		node: ProseNode,
		view: EditorView,
		getPos: () => number | undefined,
	) => NodeView
> {
	const views: Record<
		string,
		(
			node: ProseNode,
			view: EditorView,
			getPos: () => number | undefined,
		) => NodeView
	> = {
		paragraph: (node) => {
			const { dom, contentDOM, chip } = blockView(
				node,
				"p",
				"visual-paragraph",
			);
			return {
				dom,
				contentDOM,
				update(next) {
					if (next.type.name !== node.type.name) {
						return false;
					}
					applyMarks(dom, chip, next);
					return true;
				},
			};
		},
		rawBlock: (node) => {
			const { dom, contentDOM, chip } = blockView(node, "pre", "visual-raw");
			const label = el("p", "visual-raw-label", m.visual_editor_raw());
			notText(label);
			dom.insertBefore(label, contentDOM);
			return {
				dom,
				contentDOM,
				update(next) {
					if (next.type.name !== node.type.name) {
						return false;
					}
					applyMarks(dom, chip, next);
					return true;
				},
			};
		},
		heading: (node, view, getPos) => {
			const controls = el("div", "visual-agenda-controls");
			const publicTitle = el("span", "visual-chip visual-chip-title");
			const extra = el("div", "visual-chips", undefined);
			extra.append(publicTitle);
			const { dom, contentDOM, chip } = blockView(
				node,
				`h${String(node.attrs.level)}`,
				"visual-heading",
				extra,
			);
			dom.prepend(controls);
			// The toggle sits before the agenda controls, so subheadings have one too.
			const toggle = el("button", "visual-fold-toggle");
			toggle.type = "button";
			const chevron = el("span", "visual-fold-chevron", "▾");
			chevron.setAttribute("aria-hidden", "true");
			toggle.append(chevron);
			dom.prepend(toggle);
			notText(toggle, controls, extra);
			/** The index of this heading among the top-level blocks, while it is in the document. */
			const indexOf = (): number | undefined => {
				const position = getPos();
				return position === undefined
					? undefined
					: view.state.doc.resolve(position).index(0);
			};
			toggle.addEventListener("click", () => {
				const index = indexOf();
				if (index !== undefined) {
					actions.fold.setCollapsed(index, !actions.fold.isCollapsed(index));
				}
			});
			/** Shows the toggle's state: its name, its chevron, and what it controls. */
			const paintToggle = () => {
				const index = indexOf();
				const collapsed =
					index === undefined ? undefined : actions.fold.isCollapsed(index);
				toggle.hidden = collapsed === undefined;
				if (index === undefined || collapsed === undefined) {
					return;
				}
				const current = view.state.doc.child(index);
				const title = current.textContent;
				const item = current.attrs.level === 2;
				toggle.setAttribute("aria-expanded", String(!collapsed));
				toggle.setAttribute(
					"aria-label",
					collapsed
						? item
							? m.fold_expand_item({ title })
							: m.fold_expand_subheading({ title })
						: item
							? m.fold_collapse_item({ title })
							: m.fold_collapse_subheading({ title }),
				);
				chevron.textContent = collapsed ? "▸" : "▾";
				const section = actions.fold.sectionId(index);
				if (section === undefined) {
					toggle.removeAttribute("aria-controls");
				} else {
					toggle.setAttribute("aria-controls", section);
				}
				if (collapsed) {
					toggle.setAttribute(
						"aria-describedby",
						actions.fold.summaryId(index),
					);
				} else {
					toggle.removeAttribute("aria-describedby");
				}
			};
			const unsubscribeFold = actions.fold.subscribe(() => paintToggle());
			/** The agenda position of the item, while it is one. */
			let at: number | undefined;
			/** Moves the item by a step of agenda positions, when it is one and still in the document. */
			const moveBy = (step: number) => {
				const position = getPos();
				if (position !== undefined && at !== undefined) {
					actions.moveAgendaItem(
						view.state.doc.resolve(position).index(0),
						at + step,
						step < 0 ? "up" : "down",
					);
				}
			};
			const up = el("button", "visual-move", "↑");
			up.type = "button";
			up.addEventListener("click", () => moveBy(-1));
			const down = el("button", "visual-move", "↓");
			down.type = "button";
			down.addEventListener("click", () => moveBy(1));
			const handle = el("button", "visual-drag", "⠿");
			handle.type = "button";
			handle.draggable = true;
			// Dragging needs a pointer: the buttons beside it do the same from the keyboard, so the handle is
			// neither a tab stop nor read out.
			handle.tabIndex = -1;
			handle.setAttribute("aria-hidden", "true");
			handle.title = m.visual_editor_drag();
			handle.addEventListener("dragstart", (event) => {
				const position = getPos();
				if (position !== undefined) {
					event.dataTransfer?.setData(
						"text/plain",
						String(view.state.doc.resolve(position).index(0)),
					);
				}
			});
			controls.append(handle, up, down);
			dom.addEventListener("dragover", (event) => {
				event.preventDefault();
			});
			dom.addEventListener("drop", (event) => {
				event.preventDefault();
				const from = Number(event.dataTransfer?.getData("text/plain"));
				if (Number.isInteger(from) && at !== undefined) {
					actions.moveAgendaItem(from, at);
				}
			});
			const sync = (current: ProseNode, position: number | undefined) => {
				const title = current.attrs.publicTitle as string | null;
				publicTitle.hidden = title === null || current.attrs.own !== true;
				publicTitle.textContent =
					title === null ? "" : m.visual_editor_public_title({ title });
				const agenda = current.attrs.level === 2 && position !== undefined;
				controls.hidden = !agenda;
				const item = { title: current.textContent };
				up.setAttribute("aria-label", m.visual_editor_move_up(item));
				down.setAttribute("aria-label", m.visual_editor_move_down(item));
				at = agenda
					? agendaPositionAt(
							view.state.doc,
							view.state.doc.resolve(position).index(0),
						)
					: undefined;
				// The move controls are disabled while the agenda is locked for this user (SPEC §6.6).
				const locked = actions.structureLocked?.() ?? false;
				handle.disabled = locked;
				up.disabled = locked || at === undefined || at === 0;
				down.disabled =
					locked || at === undefined || at === agendaCount(view.state.doc) - 1;
			};
			sync(node, getPos());
			// A change of the agenda lock alone does not update this view: it reads the lock again.
			const unsubscribeLock = actions.subscribeLock?.(() => {
				const position = getPos();
				if (position !== undefined) {
					sync(view.state.doc.nodeAt(position) ?? node, position);
				}
			});
			paintToggle();
			return {
				dom,
				contentDOM,
				update(next) {
					if (
						next.type.name !== "heading" ||
						next.attrs.level !== node.attrs.level
					) {
						return false;
					}
					applyMarks(dom, chip, next);
					sync(next, getPos());
					paintToggle();
					return true;
				},
				stopEvent(event) {
					return (
						controls.contains(event.target as Node) ||
						toggle.contains(event.target as Node)
					);
				},
				ignoreMutation(mutation) {
					return (
						!contentDOM.contains(mutation.target) &&
						mutation.target !== contentDOM
					);
				},
				destroy() {
					unsubscribeFold();
					unsubscribeLock?.();
				},
			};
		},
	};
	// A registry allows one block type per lang, so each registered type has one view.
	for (const { contribution } of actions.registry.registrations) {
		const { lang, schema } = contribution;
		if (lang !== undefined) {
			views[typeNodeName(lang)] = (node, view, getPos) =>
				typeNodeView(lang, formFieldsOf(schema), node, view, getPos, actions);
		}
	}
	views[PROTOCOL_FRONT_MATTER] = (node, view, getPos) =>
		protocolFrontMatterView(
			node,
			view,
			getPos,
			actions.editFrontMatter,
			actions.protocolSchema,
		);
	return views;
}

/**
 * The host's node views with those of a plugin in place of them, by the `lang` of the block type. A plugin's view
 * that fails gives way to the host's, so the block stays readable and editable.
 */
export function withNodeViews(
	host: NodeViews,
	own: NodeViews,
	failed: (error: unknown) => void,
): NodeViews {
	const views: Record<string, NodeViewConstructor> = { ...host };
	for (const [lang, view] of Object.entries(own)) {
		const name = typeNodeName(lang);
		const original = host[name];
		// A block type that is not enabled now has no node, so there is nothing to show.
		if (original === undefined) continue;
		views[name] = (...args) => {
			try {
				return view(...args);
			} catch (error) {
				failed(error);
				return original(...args);
			}
		};
	}
	return views;
}

/** The node view of a block type: its form and its body. */
export function typeNodeView(
	lang: string,
	fields: readonly FormField[],
	node: ProseNode,
	view: EditorView,
	getPos: () => number | undefined,
	actions: NodeViewActions,
): NodeView {
	const form = frontMatterForm(
		fields,
		(key, value) =>
			writeFrontMatterKey(view, getPos, actions.editFrontMatter, key, value),
		(key) => actions.fieldWidget?.(lang, key),
	);
	form.sync(frontMatterOf(node));
	const { dom, contentDOM, chip } = blockView(
		node,
		"pre",
		`visual-type visual-type-${lang}`,
	);
	const heading = el(
		"p",
		"visual-type-label",
		m.visual_editor_block_type({ type: lang }),
	);
	const body = el("div", "visual-type-body");
	body.append(contentDOM);
	notText(heading, form.dom);
	dom.replaceChildren(chip, heading, form.dom, body);
	contentDOM.setAttribute("aria-label", m.visual_editor_body());
	applyMarks(dom, chip, node);
	return {
		dom,
		contentDOM,
		update(next) {
			if (next.type.name !== node.type.name) {
				return false;
			}
			applyMarks(dom, chip, next);
			form.sync(frontMatterOf(next));
			return true;
		},
		stopEvent(event) {
			return form.dom.contains(event.target as Node);
		},
		ignoreMutation(mutation) {
			return (
				!contentDOM.contains(mutation.target) && mutation.target !== contentDOM
			);
		},
		destroy() {
			form.destroy();
		},
	};
}
