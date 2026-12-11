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
import type { EditorView, NodeView } from "@tiptap/pm/view";
import { parse, stringify } from "yaml";
import { m } from "#lib/i18n/generated/messages.js";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { typeNodeName } from "../bridge/schema.ts";
import { agendaCount, agendaPositionAt } from "./positions.ts";

/** A node view factory of one node type. */
export type NodeViewFactory = (
	node: ProseNode,
	view: EditorView,
	getPos: () => number | undefined,
) => NodeView;

/** What a node view calls the editor for: an agenda item moved to a position. */
export interface NodeViewActions {
	/** Moves the agenda item at a block index to an agenda position. */
	moveAgendaItem(index: number, to: number): void;
	/** The registry, for the schemas of the block types. */
	readonly registry: SyntaxRegistry;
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

/** The chip that says a block is internal, with its lock icon. */
function internalChip(): HTMLElement {
	const chip = el("span", "visual-chip visual-chip-internal");
	chip.innerHTML = LOCK;
	chip.append(m.visual_editor_internal_chip());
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

/** The fields of a registered type's schema: the key, and the kind of input it takes. */
interface Field {
	readonly key: string;
	readonly kind: "boolean" | "number" | "choice" | "text";
	readonly options: string[];
}

/** The fields of a valibot object schema, as the form shows them. */
export function fieldsOf(schema: unknown): Field[] {
	const entries = (schema as { entries?: Record<string, unknown> } | undefined)
		?.entries;
	if (entries === undefined) {
		return [];
	}
	return Object.entries(entries).map(([key, entry]) => {
		let current = entry as {
			type: string;
			wrapped?: unknown;
			options?: string[];
		};
		while (
			(current.type === "optional" || current.type === "nullable") &&
			current.wrapped !== undefined
		) {
			current = current.wrapped as typeof current;
		}
		if (current.type === "picklist") {
			return { key, kind: "choice", options: [...(current.options ?? [])] };
		}
		if (current.type === "boolean") {
			return { key, kind: "boolean", options: [] };
		}
		if (current.type === "number") {
			return { key, kind: "number", options: [] };
		}
		return { key, kind: "text", options: [] };
	});
}

/** The YAML object of a front matter, or an empty object when it is not a mapping. */
function dataOf(source: string | null): Record<string, unknown> {
	if (source === null || source.trim() === "") {
		return {};
	}
	try {
		const data = parse(source) as unknown;
		return typeof data === "object" && data !== null && !Array.isArray(data)
			? (data as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

/** The form of a block type: one control per field, changing the front matter as it is edited. */
function formFor(
	node: ProseNode,
	fields: Field[],
	write: (data: Record<string, unknown>) => void,
): { dom: HTMLElement; sync(node: ProseNode): void } {
	const fieldset = el("fieldset", "visual-form");
	const legend = el("legend", undefined, m.visual_editor_fields());
	fieldset.append(legend);
	const inputs = new Map<string, HTMLInputElement | HTMLSelectElement>();
	if (fields.length === 0) {
		fieldset.append(el("p", "visual-form-empty", m.visual_editor_no_fields()));
	}
	for (const field of fields) {
		const id = `${crypto.randomUUID()}-${field.key}`;
		const row = el("div", "visual-field");
		const label = el("label", undefined, field.key);
		label.htmlFor = id;
		let input: HTMLInputElement | HTMLSelectElement;
		if (field.kind === "choice") {
			const select = el("select");
			for (const option of field.options) {
				const item = el("option", undefined, option);
				item.value = option;
				select.append(item);
			}
			input = select;
		} else {
			const text = el("input");
			text.type =
				field.kind === "boolean"
					? "checkbox"
					: field.kind === "number"
						? "number"
						: "text";
			input = text;
		}
		input.id = id;
		input.dataset.key = field.key;
		input.addEventListener("change", () => {
			const data = dataOf(node.attrs.frontMatter as string | null);
			data[field.key] = readValue(input, field.kind);
			write(data);
		});
		inputs.set(field.key, input);
		row.append(label, input);
		fieldset.append(row);
	}
	return {
		dom: fieldset,
		sync(current) {
			const data = dataOf(current.attrs.frontMatter as string | null);
			for (const [key, input] of inputs) {
				if (document.activeElement === input) {
					continue;
				}
				setValue(input, data[key]);
			}
		},
	};
}

/** The value of a form control, as the YAML value it stands for. */
function readValue(
	input: HTMLInputElement | HTMLSelectElement,
	kind: Field["kind"],
): unknown {
	if (kind === "boolean") {
		return (input as HTMLInputElement).checked;
	}
	if (kind === "number") {
		const number = Number((input as HTMLInputElement).value);
		return Number.isNaN(number) ? undefined : number;
	}
	return input.value;
}

/** Shows a YAML value in a form control. */
function setValue(
	input: HTMLInputElement | HTMLSelectElement,
	value: unknown,
): void {
	if (input instanceof HTMLInputElement && input.type === "checkbox") {
		input.checked = value === true;
	} else if (value === undefined || value === null) {
		input.value = "";
	} else {
		input.value = String(value);
	}
}

/** The front matter text a form writes: the YAML of the data, one document of YAML lines. */
function frontMatterOf(data: Record<string, unknown>): string {
	const keys = Object.keys(data).filter((key) => data[key] !== undefined);
	return keys.length === 0
		? ""
		: stringify(Object.fromEntries(keys.map((key) => [key, data[key]])));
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
			/** The agenda position of the item, while it is one. */
			let at: number | undefined;
			const moveTo = (to: number) => {
				const position = getPos();
				if (position !== undefined && at !== undefined) {
					actions.moveAgendaItem(view.state.doc.resolve(position).index(0), to);
				}
			};
			const up = el("button", "visual-move", "↑");
			up.type = "button";
			up.setAttribute("aria-label", m.visual_editor_move_up());
			up.addEventListener("click", () => moveTo((at ?? 0) - 1));
			const down = el("button", "visual-move", "↓");
			down.type = "button";
			down.setAttribute("aria-label", m.visual_editor_move_down());
			down.addEventListener("click", () => moveTo((at ?? 0) + 1));
			const handle = el("button", "visual-drag", "⠿");
			handle.type = "button";
			handle.draggable = true;
			handle.setAttribute("aria-label", m.visual_editor_drag());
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
				at = agenda
					? agendaPositionAt(
							view.state.doc,
							view.state.doc.resolve(position).index(0),
						)
					: undefined;
				up.disabled = at === undefined || at === 0;
				down.disabled =
					at === undefined || at === agendaCount(view.state.doc) - 1;
			};
			sync(node, getPos());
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
					return true;
				},
				stopEvent(event) {
					return controls.contains(event.target as Node);
				},
				ignoreMutation(mutation) {
					return (
						!contentDOM.contains(mutation.target) &&
						mutation.target !== contentDOM
					);
				},
			};
		},
	};
	for (const [lang, schema] of typesOf(actions.registry)) {
		views[typeNodeName(lang)] = (node, view, getPos) =>
			typeNodeView(lang, fieldsOf(schema), node, view, getPos);
	}
	return views;
}

/** The block types of a registry with their schemas, one entry per lang. */
function typesOf(registry: SyntaxRegistry): Array<[string, unknown]> {
	const types = new Map<string, unknown>();
	for (const registration of registry.registrations) {
		const lang = registration.contribution.lang;
		if (lang !== undefined && !types.has(lang)) {
			types.set(lang, registration.contribution.schema);
		}
	}
	return [...types];
}

/** The node view of a block type: its form and its body. */
export function typeNodeView(
	lang: string,
	fields: Field[],
	node: ProseNode,
	view: EditorView,
	getPos: () => number | undefined,
): NodeView {
	const form = formFor(node, fields, (data) => {
		const position = getPos();
		if (position === undefined) {
			return;
		}
		const current = view.state.doc.nodeAt(position);
		if (current === null) {
			return;
		}
		view.dispatch(
			view.state.tr.setNodeMarkup(position, undefined, {
				...current.attrs,
				frontMatter: frontMatterOf(data),
			}),
		);
	});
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
			form.sync(next);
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
	};
}
