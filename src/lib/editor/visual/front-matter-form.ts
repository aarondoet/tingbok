/*
 * The front-matter form of the visual editor (ADR 0052): one control per field of a schema, shown in
 * the protocol's own front-matter node and in the node of every block type. The form keeps no state
 * of its own: it reads the front matter's YAML when its node changes, and a change writes one key
 * through `editFrontMatter`, the structured-edit path, so the YAML comments and key order survive.
 *
 * The views touch the document only through the bridge: they never change a ProseMirror node.
 */
import type { Node as ProseNode } from "@tiptap/pm/model";
import type { EditorView, NodeView } from "@tiptap/pm/view";
import type { GenericSchema } from "valibot";
import { parse } from "yaml";
import { m } from "#lib/i18n/generated/messages.js";
import type { MountedWidget, MountWidget } from "./field-widget.svelte.ts";
import { type FormField, formFieldsOf } from "#lib/syntax/frontmatter-edit.ts";

/** Writes one key of the front matter of the top-level node at `index`; see `VisualBridge.editFrontMatter`. */
export type WriteFrontMatter = (
	index: number,
	expected: string,
	key: string,
	value: unknown,
) => void;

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

/** The YAML mapping of a front matter, or an empty object when it is empty or does not read. */
export function frontMatterData(source: string): Record<string, unknown> {
	if (source.trim() === "") {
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

/** The text a list shows: its values separated by commas. */
function listText(value: unknown): string {
	return Array.isArray(value)
		? value.map((item) => String(item)).join(", ")
		: "";
}

/** One control of the form: its input, the value it reads and the value it shows. */
interface Control {
	readonly input: HTMLInputElement | HTMLSelectElement;
	read(): unknown;
	show(value: unknown): void;
}

/** The control of a field. An optional field that is left empty reads `undefined`, which removes its key. */
function controlFor(field: FormField, id: string, hintId: string): Control {
	if (field.kind === "choice") {
		const select = el("select");
		// The empty choice comes first, so that a key the front matter lacks shows as no value.
		const none = el("option", undefined, m.visual_editor_choice_none());
		none.value = "";
		select.append(none);
		for (const option of field.options) {
			const item = el("option", undefined, option);
			item.value = option;
			select.append(item);
		}
		return {
			input: select,
			read: () => (select.value === "" ? undefined : select.value),
			show: (value) => {
				select.value =
					value === undefined || value === null ? "" : String(value);
			},
		};
	}
	if (field.kind === "boolean") {
		const box = el("input");
		box.type = "checkbox";
		return {
			input: box,
			read: () => box.checked,
			show: (value) => {
				box.checked = value === true;
			},
		};
	}
	if (field.kind === "number") {
		const number = el("input");
		number.type = "number";
		return {
			input: number,
			read: () =>
				number.value.trim() === "" ? undefined : Number(number.value),
			show: (value) => {
				number.value = typeof value === "number" ? String(value) : "";
			},
		};
	}
	const text = el("input");
	text.type = "text";
	text.setAttribute("aria-describedby", hintId);
	text.id = id;
	if (field.kind === "list") {
		return {
			input: text,
			read: () => {
				const values = text.value
					.split(",")
					.map((value) => value.trim())
					.filter((value) => value !== "");
				return values.length === 0 && !field.required ? undefined : values;
			},
			show: (value) => {
				text.value = listText(value);
			},
		};
	}
	return {
		input: text,
		read: () =>
			text.value.trim() === "" && !field.required ? undefined : text.value,
		show: (value) => {
			text.value = value === undefined || value === null ? "" : String(value);
		},
	};
}

/** The plugin's control of a field, if one has any. */
export type WidgetFor = (key: string) => MountWidget | undefined;

/** One field of the form: it shows the value of the text, and lets go of what it mounted. */
interface FieldRow {
	sync(value: unknown): void;
	destroy(): void;
}

/** The row of a field with the control its schema gives, which keeps its value while it has the focus. */
function generatedRow(
	row: HTMLElement,
	field: FormField,
	id: string,
	onChange: (key: string, value: unknown) => void,
): FieldRow {
	const hintId = `${id}-hint`;
	const control = controlFor(field, id, hintId);
	control.input.id = id;
	control.input.dataset.key = field.key;
	if (field.required) {
		control.input.required = true;
	}
	control.input.addEventListener("change", () => {
		onChange(field.key, control.read());
	});
	row.append(control.input);
	if (field.kind === "list") {
		const hint = el("p", "visual-field-hint", m.visual_editor_list_hint());
		hint.id = hintId;
		row.append(hint);
	}
	return {
		sync(value) {
			if (document.activeElement !== control.input) {
				control.show(value);
			}
		},
		destroy() {},
	};
}

/**
 * The row of a field with a plugin's control. It is mounted with the first value, so the control never sees the
 * field without it. A control that fails gives way to the generated one.
 */
function widgetRow(
	row: HTMLElement,
	field: FormField,
	id: string,
	onChange: (key: string, value: unknown) => void,
	mountWidget: MountWidget,
): FieldRow {
	const box = el("div", "visual-field-widget");
	row.append(box);
	let latest: unknown;
	let widget: MountedWidget | undefined;
	let fallback: FieldRow | undefined;
	return {
		sync(value) {
			latest = value;
			if (fallback !== undefined) {
				fallback.sync(value);
			} else if (widget !== undefined) {
				widget.show(value);
			} else {
				widget = mountWidget(
					box,
					{
						id,
						value,
						required: field.required,
						onchange: (next) => onChange(field.key, next),
					},
					() => {
						box.remove();
						fallback = generatedRow(row, field, id, onChange);
						fallback.sync(latest);
					},
				);
			}
		},
		destroy() {
			widget?.destroy();
		},
	};
}

/**
 * The form of a set of fields. `onChange` receives the key and the value a change makes (`undefined`
 * removes the key). `sync` shows the values of a front matter, except in a generated control that has focus.
 */
export function frontMatterForm(
	fields: readonly FormField[],
	onChange: (key: string, value: unknown) => void,
	widgetFor?: WidgetFor,
): { dom: HTMLElement; sync(source: string): void; destroy(): void } {
	const fieldset = el("fieldset", "visual-form");
	fieldset.append(el("legend", undefined, m.visual_editor_fields()));
	if (fields.length === 0) {
		fieldset.append(el("p", "visual-form-empty", m.visual_editor_no_fields()));
	}
	const rows = new Map<string, FieldRow>();
	for (const field of fields) {
		const id = `${crypto.randomUUID()}-${field.key}`;
		const row = el("div", "visual-field");
		const label = el("label", undefined, field.key);
		label.htmlFor = id;
		if (field.required) {
			label.append(
				" ",
				el("span", "visual-field-required", m.visual_editor_field_required()),
			);
		}
		row.append(label);
		const mountWidget = widgetFor?.(field.key);
		rows.set(
			field.key,
			mountWidget === undefined
				? generatedRow(row, field, id, onChange)
				: widgetRow(row, field, id, onChange, mountWidget),
		);
		fieldset.append(row);
	}
	return {
		dom: fieldset,
		sync(source) {
			const data = frontMatterData(source);
			for (const [key, row] of rows) {
				row.sync(data[key]);
			}
		},
		destroy() {
			for (const row of rows.values()) {
				row.destroy();
			}
		},
	};
}

/**
 * Writes a change of a form into the text: the node's position gives its index among the top-level
 * nodes, and its current front matter is the text the change was made against.
 */
export function writeFrontMatterKey(
	view: EditorView,
	getPos: () => number | undefined,
	write: WriteFrontMatter,
	key: string,
	value: unknown,
): void {
	const position = getPos();
	if (position === undefined) {
		return;
	}
	// The position of a live node view holds its own node.
	const current = view.state.doc.nodeAt(position);
	if (current === null) {
		return;
	}
	const index = view.state.doc.resolve(position).index(0);
	write(index, frontMatterOf(current), key, value);
}

/** The YAML source of a node's front matter attribute (`""` when it has none). */
export function frontMatterOf(node: ProseNode): string {
	return String(node.attrs.frontMatter ?? "");
}

/** The node view of the protocol's own front matter: a form generated from the protocol's schema. */
export function protocolFrontMatterView(
	node: ProseNode,
	view: EditorView,
	getPos: () => number | undefined,
	write: WriteFrontMatter,
	protocolSchema: GenericSchema | undefined,
): NodeView {
	const form = frontMatterForm(formFieldsOf(protocolSchema), (key, value) =>
		writeFrontMatterKey(view, getPos, write, key, value),
	);
	form.sync(frontMatterOf(node));
	const dom = el("div", "visual-block visual-protocol");
	dom.append(
		el("p", "visual-type-label", m.visual_editor_protocol_front_matter()),
		form.dom,
	);
	return {
		dom,
		update(next) {
			if (next.type !== node.type) {
				return false;
			}
			form.sync(frontMatterOf(next));
			return true;
		},
		stopEvent(event) {
			return form.dom.contains(event.target as Node);
		},
		// The form changes its own DOM; ProseMirror must not re-read it. Selection is still handled.
		ignoreMutation(mutation) {
			return mutation.type !== "selection";
		},
	};
}
