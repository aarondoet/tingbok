/*
 * The problems panel: a list of every diagnostic of the protocol (suppressed ones too, dimmed), each as
 * a `DiagnosticEntry` with its actions. It replaces CodeMirror's own panel, whose option list cannot
 * hold buttons. The panel is a labelled region with a heading that takes the focus when it opens;
 * Escape or "Close" closes it and returns the focus to the text.
 */
import { type Extension, StateEffect, StateField } from "@codemirror/state";
import { type EditorView, showPanel } from "@codemirror/view";
import { m } from "#lib/i18n/generated/messages.js";
import type { DiagnosticItem } from "../diagnostics/items.ts";
import {
	type EntryRenderer,
	entryKey,
	entrySignature,
	type ItemRef,
} from "./entries.ts";

const setOpen = StateEffect.define<boolean>();

/** The panel of each view: the factory finds its controller through the view. */
const controllers = new WeakMap<EditorView, PanelController>();

function panelFactory(view: EditorView) {
	const controller = controllers.get(view) as PanelController;
	return { dom: controller.dom, top: false, mount: () => controller.shown() };
}

const openField = StateField.define<boolean>({
	create: () => false,
	update(value, transaction) {
		for (const effect of transaction.effects) {
			if (effect.is(setOpen)) {
				return effect.value;
			}
		}
		return value;
	},
	provide: (field) =>
		showPanel.from(field, (open) => (open ? panelFactory : null)),
});

/** The mounted entry of a diagnostic and what it was rendered from. */
interface Row {
	readonly li: HTMLElement;
	readonly ref: ItemRef;
	readonly signature: string;
}

/**
 * Makes `order` the children of the list. A child that stays is not taken out, because that would take the
 * focus from a button or a field in it.
 */
function showInOrder(list: HTMLElement, order: readonly HTMLElement[]): void {
	const kept = new Set<Element>(order);
	for (const child of [...list.children]) {
		if (!kept.has(child)) {
			child.remove();
		}
	}
	let next = list.firstElementChild;
	for (const child of order) {
		if (child === next) {
			next = child.nextElementSibling;
		} else {
			list.insertBefore(child, next);
		}
	}
}

/** The panel of one editor. */
export interface PanelController {
	readonly dom: HTMLElement;
	readonly extension: Extension;
	/** The diagnostics now; the panel updates in place. */
	update(
		items: readonly DiagnosticItem[],
		text: string,
		canEdit: boolean,
	): void;
	open(): void;
	close(): void;
	/** Called when the panel is on the page. */
	shown(): void;
}

/** Makes the panel of a view. `bind` registers the view once it exists. */
export function createProblemsPanel(
	view: () => EditorView,
	entries: EntryRenderer,
): PanelController {
	const dom = document.createElement("section");
	dom.className = "cm-panel cm-panel-lint source-problems";
	dom.setAttribute("aria-label", m.source_editor_problems_panel());
	const heading = document.createElement("h2");
	heading.className = "source-problems-heading";
	heading.tabIndex = -1;
	const close = document.createElement("button");
	close.type = "button";
	close.className = "source-problems-close";
	close.textContent = m.lintentry_popover_close();
	const header = document.createElement("div");
	header.className = "source-problems-header";
	header.append(heading, close);
	const list = document.createElement("ul");
	list.className = "source-problems-list";
	dom.append(header, list);
	let rows = new Map<string, Row>();
	/** The latest diagnostics, drawn when the panel is open. */
	let latest: {
		items: readonly DiagnosticItem[];
		text: string;
		canEdit: boolean;
	} = {
		items: [],
		text: "",
		canEdit: false,
	};

	const controller: PanelController = {
		dom,
		extension: openField,
		update(items, text, canEdit) {
			latest = { items, text, canEdit };
			// A closed panel is not on the page: its entries would be unmounted as detached.
			if (!dom.isConnected) {
				return;
			}
			heading.textContent = m.source_editor_problems({ count: items.length });
			const next = new Map<string, Row>();
			const seen = new Map<string, number>();
			const order: HTMLElement[] = [];
			for (const item of items) {
				const base = entryKey(item, text);
				const occurrence = seen.get(base) ?? 0;
				seen.set(base, occurrence + 1);
				const key = `${base}#${occurrence}`;
				const signature = entrySignature(item, canEdit);
				const old = rows.get(key);
				if (old !== undefined && old.signature === signature) {
					old.ref.current = item;
					next.set(key, old);
					order.push(old.li);
					continue;
				}
				const ref: ItemRef = { current: item };
				const li = document.createElement("li");
				li.append(entries.render(ref));
				next.set(key, { li, ref, signature });
				order.push(li);
			}
			rows = next;
			showInOrder(list, order);
			entries.prune();
			entries.restoreFocus();
		},
		open() {
			view().dispatch({ effects: setOpen.of(true) });
			controller.update(latest.items, latest.text, latest.canEdit);
		},
		close() {
			const editor = view();
			editor.dispatch({ effects: setOpen.of(false) });
			rows = new Map();
			list.replaceChildren();
			entries.prune();
			editor.focus();
		},
		shown() {
			heading.focus();
		},
	};
	close.addEventListener("click", () => controller.close());
	dom.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			event.preventDefault();
			controller.close();
		}
	});
	return controller;
}

/** Registers the controller of a view, so the panel factory can find it. */
export function bindPanel(editor: EditorView, controller: PanelController) {
	controllers.set(editor, controller);
}
