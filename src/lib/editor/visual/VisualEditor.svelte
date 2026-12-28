<!--
	The visual editor of one protocol: ProseMirror's view on the bridge's state (ADR 0048, ADR 0050).
	Every change the view makes is a transaction that the bridge writes to the protocol's text, so the
	source editor and the other collaborators see it at once.

	The toolbar is an ARIA toolbar with a roving tab stop: Tab reaches it once, the arrow keys move
	between its buttons. Every button has its text. A live region announces what an action did.
	Typing `/` on an empty line opens the block palette; Tab on a shorthand line expands it.
-->
<script lang="ts">
	import {
		getAllContexts,
		getContext,
		onMount,
		setContext,
		tick,
		untrack,
	} from "svelte";
	import { Button } from "@tingbok/plugin-sdk/ui";
	import { Selection, TextSelection } from "@tiptap/pm/state";
	import { EditorView } from "@tiptap/pm/view";
	import type { Node as ProseNode } from "@tiptap/pm/model";
	import type { Awareness } from "@y/protocols/awareness";
	import type * as Y from "@y/y";
	import { m } from "#lib/i18n/generated/messages.js";
	import { messageText } from "../source/messages.ts";
	import { expandLine } from "../source/shorthand.ts";
	import { SOURCE_TEXT_NAME, VisualBridge } from "../bridge/bridge.ts";
	import { typeNodeName } from "../bridge/schema.ts";
	import { Temporal } from "#lib/time/temporal.ts";
	import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
	import type { LintOptions } from "#lib/syntax/lint.ts";
	import DiagnosticEntry from "../diagnostics/DiagnosticEntry.svelte";
	import {
		type ActionHost,
		outcomeMessage,
		runAction,
	} from "../diagnostics/actions.ts";
	import type { IgnoreAction } from "../diagnostics/ignore.ts";
	import {
		type DiagnosticItem,
		diagnosticItems,
	} from "../diagnostics/items.ts";
	import {
		FIX_REFRESH_MS,
		fixOutcomeMessage,
		type QuickFixes,
	} from "../diagnostics/quickfixes.ts";
	import { type Marker, diagnosticMarkers, markersKey } from "./diagnostics.ts";
	import { internalItems } from "./internal-items.ts";
	import {
		type ListItemMark,
		listItemMark,
		setListItemMarks,
	} from "./list-items.ts";
	import {
		type TagContext,
		completeTag,
		tagContextAt,
		tagOptions,
	} from "./tag-completion.ts";
	import {
		actionsClientOf,
		RUNTIME_CONTEXT,
		Slot,
	} from "@tingbok/plugin-sdk/client";
	import type { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
	import { addEach, loadVisualExtensions, logFailure } from "../extensions.ts";
	import { writeFrontMatterKey } from "./front-matter-form.ts";
	import { widgetMounter } from "./field-widget.svelte.ts";
	import InsertMenu from "./InsertMenu.svelte";
	import { FIRST_TOOL, moveToolFocus, type Roving, ROVING } from "./roving.ts";
	import VisualTool from "./VisualTool.svelte";
	import AttachmentPicker from "./AttachmentPicker.svelte";
	import {
		IMAGE_INSERT_ID,
		type InsertEntry,
		entryLabel,
		insertEntries,
		presetSource,
	} from "./inserts.ts";
	import type { AttachmentEntry } from "#lib/syntax/images.ts";
	import {
		levelSource,
		prefixSource,
		setInternalSource,
		wrapSpan,
	} from "./operations.ts";
	import { type NodeViews, nodeViewsFor, withNodeViews } from "./nodeviews.ts";
	import type { GenericSchema } from "valibot";
	import { undoKeymap } from "./undo-keys.ts";
	import { type PresenceUser, presencePlugin } from "./presence.ts";
	import { caretAtParagraphEnd, shorthandGhost } from "./shorthand-ghost.ts";
	import {
		foldControls,
		foldKey,
		foldPlugin,
		keepCaretVisible,
	} from "./folding.ts";
	import { type FoldStore, createFoldStore } from "../fold.svelte.ts";
	import { labelsOf } from "../fold-summary.ts";
	import { type AgendaLock, structureLocked } from "../agenda-lock.ts";
	import { SvelteSet } from "svelte/reactivity";

	type Props = {
		/** The protocol being edited; without it the toolbar has no tools of plugins. */
		protocolId?: string;
		/** The protocol's Yjs text. */
		ytext: Y.Node;
		/** The awareness of the room: the collaborators' cursors. */
		awareness: Awareness;
		registry: SyntaxRegistry;
		/** This user, as the collaborators see the cursor. */
		user: PresenceUser;
		/** The locale and the zone the shorthand and its messages use. */
		locale: string;
		timeZone: string;
		/**
		 * The page's fold state, shared with the other panes of the page. The editor makes its own when
		 * none is given, and destroys only the store it made.
		 */
		folds?: FoldStore;
		/**
		 * The session's undo manager (`createSessionUndo`), shared with the source editor of the page so
		 * that Mod-Z undoes either editor's edits. The editor makes its own when none is given.
		 */
		undoManager?: Y.UndoManager;
		/**
		 * The schema of the protocol's own front matter, generated from the effective schema (ADR 0052).
		 * The form shows its fields; without one the front matter has no fields. Read when the editor is
		 * created.
		 */
		frontMatterSchema?: GenericSchema;
		/**
		 * The text cannot be changed here (the user may only read, or the protocol is published): the
		 * toolbar and the Insert menu are disabled, and the view takes no input. The collaborators'
		 * changes still arrive. Read when the editor is created and whenever it changes.
		 */
		readOnly?: boolean;
		/**
		 * The agenda lock of this user. While the agenda is locked and the user may not override it, the
		 * agenda's order cannot change here: the move controls are disabled and the changes are refused.
		 * Read when the editor is created and whenever it changes.
		 */
		agendaLock?: AgendaLock;
		/**
		 * The protocol's lint options. With them the editor marks every diagnostic at the end of its line;
		 * activating a marker opens the diagnostic with its actions. Without them there are no markers.
		 */
		lint?: LintOptions;
		/**
		 * The protocol's quick fixes: the popover lists the fixes of a diagnostic first. They are asked for
		 * again every minute, so a fix that depends on the time stays current.
		 */
		quickFixes?: QuickFixes;
		/** When the protocol first became a draft, once it has; the controls of plugins get it. */
		draftedAt?: Temporal.Instant;
		/**
		 * A request to move the cursor to a character offset of the text (the publish dialog's "Go to text").
		 * Each request is a new object, so the same offset can be asked for again.
		 */
		goTo?: { offset: number };
		/** The protocol's attachments; the Insert menu's image entry lists the images among them. */
		attachments?: readonly AttachmentEntry[];
		/** Stores files as attachments and answers the ones stored; absent when the user may not upload. */
		onUpload?: (files: File[]) => Promise<readonly { name: string }[]>;
		/**
		 * The tags a `#` completes to: the tags of the protocols the reader may read internally, as the
		 * source editor completes them. Read when the editor is created and at each change.
		 */
		tags?: readonly string[];
	};

	let {
		protocolId,
		ytext,
		awareness,
		registry,
		user,
		locale,
		timeZone,
		folds,
		undoManager,
		frontMatterSchema,
		readOnly = false,
		agendaLock,
		lint,
		quickFixes,
		draftedAt,
		goTo,
		attachments = [],
		onUpload,
		tags = [],
	}: Props = $props();

	const uid = $props.id();
	const hintId = `${uid}-hint`;
	const reasonId = `${uid}-reason`;
	const messageContext = $derived({ locale, timeZone });

	/** The editor and its bridge, once the editor has mounted. */
	type Mounted = { view: EditorView; bridge: VisualBridge; folds: FoldStore };

	/** The open diagnostic: its marker and where its popover is. */
	type PopoverState = { marker: Marker; top: number; left: number };

	/** The open `#tag` menu: the block and the `#word` it completes, the tags it offers and where it is. */
	type TagMenu = {
		block: number;
		context: TagContext;
		options: string[];
		active: number;
		/** CSS lengths: where the menu is drawn. */
		top: string;
		left: string;
	};

	/** The block the selection is in, and what its marks are. */
	type CurrentBlock = {
		index: number;
		type: string;
		internal: boolean;
		own: boolean;
		inherited: boolean;
		empty: boolean;
		/** The list item the selection is in, when the block is a list. */
		item: ListItemMark | undefined;
	};

	let host: HTMLDivElement | undefined = $state();
	/** Set on mount, cleared on unmount: the toolbar and the menus render only while it is set. */
	let live = $state.raw<Mounted | undefined>(undefined);
	let announcement = $state("");
	let menuOpen = $state(false);
	let paletteOpen = $state(false);
	let pickerOpen = $state(false);
	let insertButton: HTMLButtonElement | undefined = $state();
	let current = $state<CurrentBlock>({
		index: 0,
		type: "paragraph",
		internal: false,
		own: false,
		inherited: false,
		empty: true,
		item: undefined,
	});

	/** The diagnostics now, as the plugin draws them; replaced by `relint`. */
	let markers: Marker[] = [];
	/** The open diagnostic: its marker and where its popover is. */
	let popover = $state.raw<PopoverState | undefined>(undefined);
	/** The open `#tag` menu, when the caret is after a `#` that starts a word. */
	let tagMenu = $state.raw<TagMenu | undefined>(undefined);
	/**
	 * The text offset of the `#` the user closed with Escape or completed: that tag does not reopen the
	 * menu until the caret leaves it.
	 */
	let tagDismissed: number | undefined;
	const tagListId = `${uid}-tags`;
	// While the menu is open, the text names its list and the tag the arrow keys have reached.
	$effect(() => {
		const dom = live?.view.dom;
		if (dom === undefined) return;
		const menu = tagMenu;
		if (menu === undefined) {
			dom.removeAttribute("aria-controls");
			dom.removeAttribute("aria-activedescendant");
			return;
		}
		dom.setAttribute("aria-controls", tagListId);
		dom.setAttribute("aria-activedescendant", `${tagListId}-${menu.active}`);
	});
	let frame: HTMLDivElement | undefined = $state();
	let popoverBox: HTMLDivElement | undefined = $state();
	/** The origin of this editor's structured edits (the bridge's own). */
	let actionOrigin: object = {};

	let publishedCursor = "";
	const entries = $derived(insertEntries(registry));

	/** The block index at a position of the visual document. */
	function indexAt(document: ProseNode, position: number): number {
		return document.resolve(position).index(0);
	}

	/** Reads the block the selection is in, for the toolbar's state. */
	function readCurrent(view: EditorView, bridge: VisualBridge): void {
		const { doc, selection } = view.state;
		const index = indexAt(doc, selection.from);
		const node = doc.child(index);
		const own = node.attrs.own === true;
		// A block whose own mark is set is internal too, whatever its scope says.
		const internal = own || node.attrs.internal === true;
		const item =
			node.type.name === "rawBlock"
				? listItemAt(bridge, view, index)
				: undefined;
		current = {
			index,
			type: node.type.name,
			internal,
			own,
			inherited: internal && !own,
			empty: node.content.size === 0,
			item,
		};
	}

	/** The list item the selection's start is in, within a raw block, or undefined outside a list. */
	function listItemAt(
		bridge: VisualBridge,
		view: EditorView,
		index: number,
	): ListItemMark | undefined {
		const source = bridge.blockSource(index);
		const offset =
			bridge.offsetAt(view.state.selection.from) - bridge.blockStart(index);
		return listItemMark(source, offset);
	}

	/** Publishes this user's selection to the collaborators, as relative positions in the text. */
	function publishCursor(view: EditorView, bridge: VisualBridge): void {
		const { anchor, head } = view.state.selection;
		const cursor = {
			anchor: bridge.encodeCursor(bridge.offsetAt(anchor)),
			head: bridge.encodeCursor(bridge.offsetAt(head)),
		};
		const serialized = JSON.stringify(cursor);
		if (serialized !== publishedCursor) {
			publishedCursor = serialized;
			awareness.setLocalStateField("visual", cursor);
		}
	}

	/** Brings the toolbar's state and the collaborators' cursor up to date after a change. */
	function afterChange(view: EditorView, bridge: VisualBridge): void {
		readCurrent(view, bridge);
		updateTagMenu(view, bridge);
		publishCursor(view, bridge);
	}

	/**
	 * Opens, moves or closes the `#tag` menu for the caret. It is offered after a `#` that starts a word,
	 * in an editable editor, with a caret (no selected text) and at least one tag that matches.
	 */
	/**
	 * The effects that set the read-only state and the agenda lock also reach this function, so its reads
	 * of the menu are not dependencies of those effects.
	 */
	function updateTagMenu(view: EditorView, bridge: VisualBridge): void {
		untrack(() => {
			const { selection } = view.state;
			const blockStart = bridge.blockStart(current.index);
			const context =
				readOnly || !selection.empty
					? undefined
					: tagContextAt(
							bridge.blockSource(current.index),
							bridge.offsetAt(selection.from) - blockStart,
						);
			if (context === undefined) {
				tagDismissed = undefined;
				tagMenu = undefined;
				return;
			}
			const start = blockStart + context.from;
			const options = tagOptions(tags, context.typed);
			if (options.length === 0 || start === tagDismissed) {
				tagMenu = undefined;
				return;
			}
			const box = (frame as HTMLDivElement).getBoundingClientRect();
			const at = view.coordsAtPos(selection.from);
			const previous = tagMenu;
			tagMenu = {
				block: current.index,
				context,
				options,
				// The arrow keys' tag stays active while the same #word is still being typed.
				active:
					previous !== undefined &&
					previous.block === current.index &&
					previous.context.from === context.from &&
					previous.context.typed === context.typed
						? Math.min(previous.active, options.length - 1)
						: 0,
				top: `${at.bottom - box.top + 4}px`,
				left: `${Math.max(0, Math.min(at.left - box.left, box.width - 240))}px`,
			};
		});
	}

	/** The keys of an open `#tag` menu: they move, complete or close it, and are not typed. */
	function tagKeydown(
		mounted: Mounted,
		menu: TagMenu,
		event: KeyboardEvent,
	): boolean {
		if (event.altKey || event.ctrlKey || event.metaKey) return false;
		const count = menu.options.length;
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			const step = event.key === "ArrowDown" ? 1 : -1;
			tagMenu = { ...menu, active: (menu.active + step + count) % count };
		} else if (
			event.key === "Enter" ||
			(event.key === "Tab" && !event.shiftKey)
		) {
			acceptTag(mounted, menu, menu.options[menu.active]);
		} else if (event.key === "Escape") {
			tagDismissed = mounted.bridge.blockStart(menu.block) + menu.context.from;
			tagMenu = undefined;
		} else {
			return false;
		}
		event.preventDefault();
		return true;
	}

	/** Completes the `#word` before the caret with a tag, and puts the caret after it. */
	function acceptTag(mounted: Mounted, menu: TagMenu, name: string): void {
		const { bridge, view } = mounted;
		const source = bridge.blockSource(menu.block);
		const completed = completeTag(source, menu.context, menu.context.to, name);
		tagDismissed = bridge.blockStart(menu.block) + menu.context.from;
		tagMenu = undefined;
		bridge.editBlock(menu.block, () => completed.source, completed.caret);
		view.focus();
		announce(m.visual_editor_tag_inserted({ tag: name }));
	}

	/** Says a message in the live region. */
	function announce(message: string): void {
		announcement = message;
	}

	/** Changes the source of the block the selection is in. */
	function editCurrent(
		mounted: Mounted,
		change: (source: string) => string | undefined,
	): void {
		mounted.bridge.editBlock(current.index, change);
	}

	/** Wraps the selected text of the block in a marker, or puts a pair of markers at the caret. */
	function markSelection(mounted: Mounted, marker: string): void {
		const { view, bridge } = mounted;
		const { from, to } = view.state.selection;
		const index = indexAt(view.state.doc, from);
		if (indexAt(view.state.doc, to) !== index) {
			announce(m.visual_editor_one_block());
			return;
		}
		const blockStart = bridge.blockStart(index);
		const start =
			Math.min(bridge.offsetAt(from), bridge.offsetAt(to)) - blockStart;
		const end =
			Math.max(bridge.offsetAt(from), bridge.offsetAt(to)) - blockStart;
		bridge.editBlock(
			index,
			(source) =>
				wrapSpan(source, start, end, marker) ??
				`${source.slice(0, start)}${marker}${marker}${source.slice(start)}`,
		);
	}

	/** Makes a link of the selected text, with a placeholder address to edit. */
	function linkSelection(mounted: Mounted): void {
		const { view, bridge } = mounted;
		const { from, to } = view.state.selection;
		const index = indexAt(view.state.doc, from);
		const blockStart = bridge.blockStart(index);
		const start =
			Math.min(bridge.offsetAt(from), bridge.offsetAt(to)) - blockStart;
		const end =
			Math.max(bridge.offsetAt(from), bridge.offsetAt(to)) - blockStart;
		bridge.editBlock(
			index,
			(source) =>
				`${source.slice(0, start)}[${source.slice(start, end)}](https://)${source.slice(end)}`,
		);
	}

	/** Sets or removes the internal mark of the current block, unless it is inherited. */
	function toggleInternal(mounted: Mounted): void {
		const { view, bridge } = mounted;
		if (current.inherited) return;
		if (current.item !== undefined) {
			// A list item takes its own mark; the selection's items take the new state.
			if (current.item.inherited) return;
			const next = !current.item.flagged;
			const blockStart = bridge.blockStart(current.index);
			const { from, to } = view.state.selection;
			const start =
				Math.min(bridge.offsetAt(from), bridge.offsetAt(to)) - blockStart;
			const end =
				Math.max(bridge.offsetAt(from), bridge.offsetAt(to)) - blockStart;
			bridge.editBlock(current.index, (source) =>
				setListItemMarks(source, start, end, next),
			);
			announce(
				next ? m.visual_editor_internal_on() : m.visual_editor_internal_off(),
			);
			return;
		}
		const next = !current.internal;
		editCurrent(mounted, (source) => setInternalSource(source, registry, next));
		announce(
			next ? m.visual_editor_internal_on() : m.visual_editor_internal_off(),
		);
	}

	/** Collapses or expands every heading of the page, and keeps the caret out of a hidden section. */
	function collapseAll(mounted: Mounted, collapse: boolean): void {
		if (collapse) {
			mounted.folds.collapseAll();
		} else {
			mounted.folds.expandAll();
		}
		keepCaretVisible(mounted.bridge, mounted.folds, registry);
		announce(
			collapse
				? m.fold_announce_collapsed_all()
				: m.fold_announce_expanded_all(),
		);
	}

	/** The labels of the block types in the fold summaries. */
	const labelOf = $derived(labelsOf(registry));

	/** The move buttons of the agenda items on the page, by agenda position: up, then down. */
	function moveButtons(position: number): HTMLButtonElement[] {
		const items = Array.from(
			(host as HTMLDivElement).querySelectorAll<HTMLElement>(
				".visual-agenda-controls:not([hidden])",
			),
		);
		return Array.from(
			(items[position] as HTMLElement).querySelectorAll<HTMLButtonElement>(
				".visual-move",
			),
		);
	}

	/**
	 * Moves an agenda item to an agenda position, and says where it went. A move with a button keeps the
	 * focus on that button of the moved item, so the same key moves it on; at the first and the last
	 * position, where that button is disabled, the focus goes to the other one.
	 */
	function moveAgenda(
		bridge: VisualBridge,
		index: number,
		to: number,
		button?: "up" | "down",
	): void {
		if (!bridge.moveAgendaItemTo(index, to)) return;
		announce(m.visual_editor_moved({ position: to + 1 }));
		if (button === undefined) return;
		const [up, down] = moveButtons(to);
		const [same, other] = button === "up" ? [up, down] : [down, up];
		(same?.disabled ? other : same)?.focus();
	}

	/** Inserts a menu entry after the current block, or in place of an empty current paragraph. */
	function pick(mounted: Mounted, entry: InsertEntry): void {
		menuOpen = false;
		paletteOpen = false;
		if (entry.id === IMAGE_INSERT_ID) {
			pickerOpen = true;
			return;
		}
		insertSource(mounted, entry.source);
		announce(m.visual_editor_inserted({ name: entryLabel(entry) }));
		mounted.view.focus();
	}

	/** Inserts Markdown after the current block, or in place of an empty current paragraph. */
	function insertSource(mounted: Mounted, source: string): void {
		if (current.type === "paragraph" && current.empty) {
			editCurrent(mounted, () => source);
		} else {
			mounted.bridge.insertBlock(current.index + 1, source);
		}
	}

	/** Inserts the images the attachment picker chose, one Markdown image after another. */
	function insertImages(mounted: Mounted, names: readonly string[]): void {
		pickerOpen = false;
		insertSource(
			mounted,
			names.map((name) => `![](${encodeURIComponent(name)})`).join("\n\n"),
		);
		announce(m.attachment_picker_inserted({ names: names.join(", ") }));
		mounted.view.focus();
	}

	/**
	 * Expands the shorthand line at the caret, or reports why it cannot be expanded. Only a caret at
	 * the end of the line expands it (SPEC §4.8); anywhere else Tab moves the focus.
	 */
	function expandAtCaret(mounted: Mounted, event: KeyboardEvent): boolean {
		if (
			current.type !== "paragraph" ||
			!caretAtParagraphEnd(mounted.view.state.selection)
		) {
			return false;
		}
		const line = mounted.view.state.doc.child(current.index).textContent;
		const result = expandLine(line, registry, {
			locale,
			timeZone,
			now: Temporal.Now.instant(),
		});
		if (result === undefined) {
			return false;
		}
		event.preventDefault();
		if (result.ok) {
			editCurrent(mounted, () => result.text);
			const warnings = result.warnings.map((warning) =>
				messageText(warning.key, messageContext, warning.inputs),
			);
			announce([m.visual_editor_expanded(), ...warnings].join(". "));
		} else {
			announce(
				m.visual_editor_expand_failed({
					reason: messageText(
						result.reason.key,
						messageContext,
						result.reason.inputs,
					),
				}),
			);
		}
		return true;
	}

	/** Keys of the editor: Tab expands a shorthand line, `/` on an empty line opens the palette. */
	function onKeydown(mounted: Mounted, event: KeyboardEvent): boolean {
		if (tagMenu !== undefined && tagKeydown(mounted, tagMenu, event)) {
			return true;
		}
		// Ctrl or Cmd with Alt and the bracket keys: collapse all, expand all (SPEC §7.7). The physical
		// key is matched, so the shortcut is the same on every keyboard layout.
		if (
			(event.ctrlKey || event.metaKey) &&
			event.altKey &&
			(event.code === "BracketLeft" || event.code === "BracketRight")
		) {
			event.preventDefault();
			collapseAll(mounted, event.code === "BracketLeft");
			return true;
		}
		if (
			event.key === "/" &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey &&
			current.type === "paragraph" &&
			current.empty
		) {
			event.preventDefault();
			paletteOpen = true;
			return true;
		}
		if (
			event.key === "Enter" &&
			!event.shiftKey &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey
		) {
			event.preventDefault();
			enter(mounted);
			return true;
		}
		if (moveCaret(mounted.view, event)) {
			event.preventDefault();
			return true;
		}
		if (
			(event.key === "Backspace" && deleteOverEdge(mounted, -1)) ||
			(event.key === "Delete" && deleteOverEdge(mounted, 1))
		) {
			event.preventDefault();
			return true;
		}
		// All of the text, without the protocol's front matter, which is a form.
		if ((event.ctrlKey || event.metaKey) && event.key === "a") {
			const { doc } = mounted.view.state;
			event.preventDefault();
			select(
				mounted.view,
				Selection.atStart(doc).from,
				Selection.atEnd(doc).to,
			);
			return true;
		}
		if (
			event.key === "Tab" &&
			!event.shiftKey &&
			!event.ctrlKey &&
			!event.altKey
		) {
			return expandAtCaret(mounted, event);
		}
		return false;
	}

	/**
	 * Enter. At the end of a block it opens an empty line after it, and at the start of a block one before
	 * it: Markdown has no empty paragraph, so that line is in this view only until something is written in
	 * it. Inside a paragraph or a heading it starts a new paragraph, and inside any other block a new line.
	 */
	function enter(mounted: Mounted): void {
		const { bridge, view, folds: store } = mounted;
		const { selection } = view.state;
		const { parentOffset, parent } = selection.$head;
		const atEnd = parentOffset === parent.content.size;
		// A second empty line would look the same as the first one, and neither is in the text.
		if (current.type === "paragraph" && current.empty) return;
		if (selection.empty && (atEnd || parentOffset === 0)) {
			// The line after a collapsed heading would be hidden with its section.
			if (atEnd) store.setCollapsed(bridge.blockStart(current.index), false);
			bridge.openLine(current.index + (atEnd ? 1 : 0));
		} else if (current.type === "paragraph" || current.type === "heading") {
			bridge.splitParagraph();
		} else {
			view.dispatch(view.state.tr.insertText("\n"));
		}
		view.dispatch(view.state.tr.scrollIntoView());
	}

	/**
	 * The position of the nearest shown text from a block boundary on: its start going forward, its end
	 * going back. A form has no text, and the blocks of a collapsed section are not shown.
	 */
	function nextText(
		view: EditorView,
		boundary: number,
		step: 1 | -1,
	): number | undefined {
		let at = view.state.doc.resolve(boundary);
		for (;;) {
			const node = step === 1 ? at.nodeAfter : at.nodeBefore;
			if (node === null) return undefined;
			const start = step === 1 ? at.pos : at.pos - node.nodeSize;
			if (node.isTextblock && !(view.nodeDOM(start) as HTMLElement).hidden) {
				return at.pos + step;
			}
			at = view.state.doc.resolve(at.pos + step * node.nodeSize);
		}
	}

	/** Selects the text between two positions, with the caret at the second one in view. */
	function select(view: EditorView, anchor: number, head: number): void {
		const { tr, doc } = view.state;
		view.dispatch(
			tr.setSelection(TextSelection.create(doc, anchor, head)).scrollIntoView(),
		);
	}

	/**
	 * The arrow keys over the edge of a block, and the keys to the start and the end of the text. The
	 * browser would stop at the parts of a block that are not text, such as the buttons of a heading.
	 * Returns false where the browser needs no help.
	 */
	function moveCaret(view: EditorView, event: KeyboardEvent): boolean {
		const { selection, doc } = view.state;
		const { key, shiftKey, ctrlKey, metaKey, altKey } = event;
		const { $head: head, anchor } = selection;
		let target: number | undefined;
		if (
			(ctrlKey && (key === "Home" || key === "End")) ||
			(metaKey && (key === "ArrowUp" || key === "ArrowDown"))
		) {
			const toStart = key === "Home" || key === "ArrowUp";
			target = toStart
				? nextText(view, 0, 1)
				: nextText(view, doc.content.size, -1);
		} else if (
			(key === "ArrowRight" || key === "ArrowLeft") &&
			!altKey &&
			!metaKey &&
			(selection.empty || shiftKey)
		) {
			const step = key === "ArrowRight" ? 1 : -1;
			const edge = step === 1 ? head.parent.content.size : 0;
			if (head.parentOffset === edge) {
				// At the edge of the text the caret stays: the browser would put it in front of a form.
				target =
					nextText(view, step === 1 ? head.after() : head.before(), step) ??
					head.pos;
			}
		}
		if (target === undefined) return false;
		select(view, shiftKey ? anchor : target, target);
		return true;
	}

	/**
	 * Backspace (`-1`) and Delete (`1`) where more than one block is concerned: they delete a selection
	 * over several blocks, close the empty line, and join a paragraph or heading with the one next to it.
	 * Returns false where the browser needs no help: inside a block.
	 */
	function deleteOverEdge(mounted: Mounted, step: 1 | -1): boolean {
		const { view, bridge } = mounted;
		const { selection, doc, tr } = view.state;
		const head = selection.$head;
		if (!selection.empty) {
			if (selection.$anchor.sameParent(head)) return false;
			view.dispatch(tr.deleteSelection().scrollIntoView());
			return true;
		}
		if (head.parentOffset !== (step === 1 ? head.parent.content.size : 0)) {
			return false;
		}
		const boundary = step === 1 ? head.after() : head.before();
		const target = nextText(view, boundary, step);
		if (bridge.emptyLine === current.index) {
			if (target !== undefined) select(view, target, target);
			return true;
		}
		const joined = [head.parent, target && doc.resolve(target).parent];
		// Other blocks have a form of their own in Markdown, which the text of a neighbour would break.
		if (
			target === boundary + step &&
			joined.every(
				(node) =>
					node &&
					(node.type.name === "paragraph" || node.type.name === "heading"),
			)
		) {
			view.dispatch(tr.join(boundary).scrollIntoView());
		}
		return true;
	}

	/** Whether a pointer is pressed in the text: the lines must not move under it. */
	let pressed = false;

	/** Closes the user's empty line when the caret has left it. */
	function closeLeftLine(mounted: Mounted): void {
		const { bridge } = mounted;
		const line = bridge.emptyLine;
		if (line === undefined || pressed) return;
		const { selection } = bridge.state;
		if (selection.$from.index(0) !== line && selection.$to.index(0) !== line) {
			bridge.closeLine();
		}
	}

	const runtime = getContext<ClientRuntime | undefined>(RUNTIME_CONTEXT);
	const contexts = getAllContexts();

	/** The id of the tool with the toolbar's one tab stop: the last focused tool, "undo" at first. */
	let toolStop = $state(FIRST_TOOL);
	/** The toolbar's tools share it with the plugins' (`VisualTool`), whose order only the page knows. */
	const roving: Roving = {
		tabindex: (id) => (id === toolStop ? 0 : -1),
		focused(id) {
			toolStop = id;
		},
		removed(id) {
			if (id === toolStop) toolStop = FIRST_TOOL;
		},
		onkeydown: moveToolFocus,
	};
	setContext(ROVING, roving);

	/** The toolbar's buttons: each has its text, and runs one action on the mounted editor. */
	const toolbar: Array<{
		id: string;
		label: string;
		run: (mounted: Mounted) => void;
	}> = $derived([
		{
			id: "undo",
			label: m.visual_editor_undo(),
			run: ({ bridge }) => bridge.undo(),
		},
		{
			id: "redo",
			label: m.visual_editor_redo(),
			run: ({ bridge }) => bridge.redo(),
		},
		{
			id: "paragraph",
			label: m.visual_editor_paragraph(),
			run: (mounted) => editCurrent(mounted, (s) => levelSource(s, 0)),
		},
		{
			id: "agenda",
			label: m.visual_editor_agenda_item(),
			run: (mounted) => editCurrent(mounted, (s) => levelSource(s, 2)),
		},
		{
			id: "h3",
			label: m.visual_editor_subheading(),
			run: (mounted) => editCurrent(mounted, (s) => levelSource(s, 3)),
		},
		{
			id: "h4",
			label: m.visual_editor_subsubheading(),
			run: (mounted) => editCurrent(mounted, (s) => levelSource(s, 4)),
		},
		{
			id: "bold",
			label: m.visual_editor_bold(),
			run: (mounted) => markSelection(mounted, "**"),
		},
		{
			id: "italic",
			label: m.visual_editor_italic(),
			run: (mounted) => markSelection(mounted, "*"),
		},
		{
			id: "code",
			label: m.visual_editor_code(),
			run: (mounted) => markSelection(mounted, "`"),
		},
		{
			id: "link",
			label: m.visual_editor_link(),
			run: (mounted) => linkSelection(mounted),
		},
		{
			id: "bullets",
			label: m.visual_editor_bullets(),
			run: (mounted) => editCurrent(mounted, (s) => prefixSource(s, "- ")),
		},
		{
			id: "numbers",
			label: m.visual_editor_numbers(),
			run: (mounted) => editCurrent(mounted, (s) => prefixSource(s, "1. ")),
		},
		{
			id: "tasks",
			label: m.visual_editor_tasks(),
			run: (mounted) => editCurrent(mounted, (s) => prefixSource(s, "- [ ] ")),
		},
		{
			id: "quote",
			label: m.visual_editor_quote(),
			run: (mounted) => editCurrent(mounted, (s) => prefixSource(s, "> ")),
		},
		{
			id: "table",
			label: m.visual_editor_table(),
			run: (mounted) => insertSource(mounted, presetSource("table")),
		},
		{
			id: "rule",
			label: m.visual_editor_rule(),
			run: (mounted) => insertSource(mounted, presetSource("rule")),
		},
		{
			id: "internal",
			label: m.visual_editor_internal(),
			run: (mounted) => toggleInternal(mounted),
		},
		{
			id: "collapse-all",
			label: m.fold_collapse_all(),
			run: (mounted) => collapseAll(mounted, true),
		},
		{
			id: "expand-all",
			label: m.fold_expand_all(),
			run: (mounted) => collapseAll(mounted, false),
		},
	]);

	/** Whether a block inserted after the current one would be inside an internal part. */
	/** The Internal tool's state: the block's mark, or the mark of the list item the selection is in. */
	const internalPressed = $derived(
		current.internal || current.item?.flagged === true,
	);
	const internalInherited = $derived(
		current.inherited || current.item?.inherited === true,
	);

	const insideForInsert = $derived(
		current.internal && current.type !== typeNodeName("internal"),
	);

	// The bridge refuses the changes of a read-only editor, and the view takes no input.
	$effect(() => {
		const mounted = live;
		if (mounted === undefined) return;
		mounted.bridge.setReadOnly(readOnly);
		mounted.view.setProps({});
	});

	// The agenda lock is the bridge's too: it refuses the changes of the structure while it holds.
	$effect(() => {
		const mounted = live;
		if (mounted === undefined) return;
		mounted.bridge.setAgendaLock(agendaLock);
		for (const listener of lockListeners) listener();
		mounted.view.setProps({});
	});

	/** The heading views that read the agenda lock for their move controls; told when it changes. */
	const lockListeners = new SvelteSet<() => void>();

	/** Lints the text and redraws the markers; the open popover follows its diagnostic. */
	function relint(mounted: Mounted): void {
		if (lint === undefined) return;
		const text = ytext.toString();
		const seen: Record<string, number> = {};
		markers = diagnosticItems(text, lint, quickFixes).map((item) => {
			const { start, end } = item.diagnostic.anchor.offsets;
			const base = `${item.diagnostic.ruleId}|${text.slice(start, end)}`;
			const n = seen[base] ?? 0;
			seen[base] = n + 1;
			return { key: `${base}#${n}`, item };
		});
		const open = popover;
		if (open !== undefined) {
			const same = markers.find((marker) => marker.key === open.marker.key);
			popover = same === undefined ? undefined : { ...open, marker: same };
		}
		mounted.bridge.dispatch(mounted.bridge.state.tr.setMeta(markersKey, true));
	}

	/** Opens the popover of a marker under it, with the focus in it. */
	function openMarker(marker: Marker, element: HTMLElement): void {
		const box = (frame as HTMLDivElement).getBoundingClientRect();
		const at = element.getBoundingClientRect();
		popover = {
			marker,
			top: at.bottom - box.top + 4,
			left: Math.max(0, Math.min(at.left - box.left, box.width - 320)),
		};
		void tick().then(() =>
			popoverBox?.querySelector<HTMLElement>(".diagnostic-entry")?.focus(),
		);
	}

	/** The marker element of a key in the page. */
	function markerOf(key: string): HTMLElement | null {
		const all = (frame as HTMLElement).querySelectorAll<HTMLElement>(
			".diagnostic-marker",
		);
		return (
			Array.from(all).find(
				(element) => element.dataset.diagnosticKey === key,
			) ?? null
		);
	}

	/** Moves the focus to the marker of a key, else to the marker now at its index, else to the text. */
	function focusNear(key: string, index: number, said = ""): void {
		const next = markers[Math.min(index, markers.length - 1)];
		const target =
			markerOf(key) ?? (next === undefined ? null : markerOf(next.key));
		if (target === null) {
			(live as Mounted).view.focus();
			// What the action did is kept: the live region is told both.
			const none = m.lintentry_announce_none_left();
			announce(`${said} ${none}`.trim());
		} else {
			target.focus();
		}
	}

	/** The style that places a popover under its marker. */
	function placement(open: PopoverState): string {
		return `top: ${open.top}px; left: ${open.left}px`;
	}

	/** Escape closes the popover; Tab stays inside it. */
	function popoverKeydown(event: KeyboardEvent): void {
		if (event.key === "Escape") {
			event.preventDefault();
			closePopover();
			return;
		}
		if (event.key !== "Tab") return;
		const stops = Array.from(
			(popoverBox as HTMLElement).querySelectorAll<HTMLElement>(
				"button, a[href], input, summary, .diagnostic-entry",
			),
		).filter((element) => element.offsetParent !== null);
		const first = stops[0] as HTMLElement;
		const last = stops[stops.length - 1] as HTMLElement;
		if (event.shiftKey && document.activeElement === first) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && document.activeElement === last) {
			event.preventDefault();
			first.focus();
		}
	}

	/** Closes the popover and returns the focus to its marker. */
	function closePopover(): void {
		const key = (popover as PopoverState).marker.key;
		const index = markers.findIndex((marker) => marker.key === key);
		popover = undefined;
		void tick().then(() => focusNear(key, index));
	}

	/** Runs an action or a fix of the open diagnostic; the focus goes to its marker, the next one or the text. */
	function act(
		run: (
			host: ActionHost,
			item: DiagnosticItem,
		) => { status: string; said: string },
	): void {
		const mounted = live as Mounted;
		const open = popover as PopoverState;
		const { item } = open.marker;
		const index = markers.findIndex((marker) => marker.key === open.marker.key);
		const { status, said } = run(
			{
				ytext,
				registry,
				origin: actionOrigin,
				undoManager: mounted.bridge.undoManager,
			},
			item,
		);
		announce(said);
		if (status !== "applied") return;
		popover = undefined;
		relint(mounted);
		void tick().then(() => focusNear(open.marker.key, index, said));
	}

	/** Runs an ignore action of the open diagnostic. */
	function ignore(action: IgnoreAction, reason: string | undefined): void {
		act((host, item) => {
			const status = runAction(host, item.diagnostic, action, reason);
			return { status, said: outcomeMessage(action, status, item.message) };
		});
	}

	/** Applies a quick fix of the open diagnostic. */
	function fix(id: string): void {
		act((host, item) => {
			const status = (quickFixes as QuickFixes).apply(
				host,
				item.diagnostic,
				id,
			);
			const label = (
				item.fixes.find((option) => option.id === id) as { label: string }
			).label;
			return { status, said: fixOutcomeMessage(status, label) };
		});
	}

	/** Moves the cursor to a character offset of the source text, in view, and focuses the text. */
	function moveCursor(mounted: Mounted, offset: number): void {
		const { view, bridge } = mounted;
		const at = bridge.positionAt(offset);
		view.focus();
		view.dispatch(
			view.state.tr
				.setSelection(Selection.near(view.state.doc.resolve(at)))
				.scrollIntoView(),
		);
	}

	/** Moves the cursor to the diagnostic's text. */
	function goToText(): void {
		const mounted = live as Mounted;
		const offset = (popover as PopoverState).marker.item.diagnostic.anchor
			.offsets.start;
		popover = undefined;
		moveCursor(mounted, offset);
	}

	// A request from outside (the publish dialog) moves the cursor once the editor exists.
	$effect(() => {
		const request = goTo;
		const mounted = live;
		if (request !== undefined && mounted !== undefined) {
			moveCursor(mounted, request.offset);
		}
	});

	onMount(() => {
		const origin = {};
		actionOrigin = origin;
		const owned = folds === undefined;
		const store = folds ?? createFoldStore(ytext, registry);
		const connected = new VisualBridge(
			ytext.doc as Y.Doc,
			SOURCE_TEXT_NAME,
			origin,
			registry,
			undoManager,
		);
		awareness.setLocalStateField("user", user);
		const fold = foldControls(
			store,
			connected,
			registry,
			`${uid}-fold`,
			announce,
		);
		const hostPlugins = [
			presencePlugin(connected, awareness),
			foldPlugin(store, registry, `${uid}-fold`, labelOf),
			shorthandGhost({
				registry,
				context: () => ({ locale, timeZone, now: Temporal.Now.instant() }),
				enabled: () => !readOnly,
			}),
			undoKeymap(connected),
			diagnosticMarkers(
				connected,
				() => markers,
				(marker, element) => openMarker(marker, element),
			),
			internalItems(),
		];
		connected.setPlugins(hostPlugins);
		const hostViews = nodeViewsFor({
			registry,
			moveAgendaItem: (index, to, button) =>
				moveAgenda(connected, index, to, button),
			structureLocked: () => structureLocked(agendaLock),
			subscribeLock: (listener) => {
				lockListeners.add(listener);
				return () => {
					lockListeners.delete(listener);
				};
			},
			editFrontMatter: (index, expected, key, value) =>
				connected.editFrontMatter(index, expected, key, value),
			fold,
			fieldWidget: (lang, field) => {
				const widget = runtime?.fieldWidget(lang, field);
				if (widget === undefined || protocolId === undefined) return undefined;
				return widgetMounter(
					widget,
					{ protocolId, locale, timeZone, draftedAt },
					contexts,
					logFailure,
				);
			},
			protocolSchema: frontMatterSchema,
		});
		const editor: EditorView = new EditorView(host as HTMLDivElement, {
			state: connected.state,
			editable: () => !readOnly,
			nodeViews: hostViews,
			attributes: {
				role: "textbox",
				"aria-multiline": "true",
				"aria-label": m.visual_editor_label(),
				"aria-describedby": hintId,
			},
			handleKeyDown: (_view, event) => onKeydown(mounted, event),
			dispatchTransaction(transaction) {
				connected.dispatch(transaction);
				editor.updateState(connected.state);
				afterChange(editor, connected);
				closeLeftLine(mounted);
			},
			handleDOMEvents: {
				mousedown: () => {
					pressed = true;
					return false;
				},
				// Leaving the text closes the `#tag` menu; a click on one of its tags keeps the focus here.
				blur: () => {
					tagMenu = undefined;
					return false;
				},
				// A protocol can have nothing but its front matter, which is a form: the caret needs a line.
				focus: (view) => {
					if (!readOnly && Selection.atEnd(view.state.doc).$head.depth === 0) {
						connected.openLine(view.state.doc.childCount);
					}
					return false;
				},
			},
		});
		const mounted: Mounted = { view: editor, bridge: connected, folds: store };
		const unsubscribe = connected.subscribe(() => {
			editor.updateState(connected.state);
			afterChange(editor, connected);
		});
		// A change of the fold state (from this editor, another pane or a node view) reaches the decorations.
		// Deferred: a change of the text can arrive inside an update of the editor.
		let foldsAlive = true;
		const unsubscribeFolds = store.subscribe(() => {
			queueMicrotask(() => {
				if (foldsAlive) {
					connected.dispatch(connected.state.tr.setMeta(foldKey, true));
				}
			});
		});
		const release = () => {
			pressed = false;
			closeLeftLine(mounted);
		};
		window.addEventListener("mouseup", release);
		const redraw = () => {
			editor.dispatch(editor.state.tr.setMeta("visual-presence", true));
		};
		awareness.on("change", redraw);
		afterChange(editor, connected);
		live = mounted;
		let open = true;
		if (protocolId !== undefined && runtime !== undefined) {
			void loadVisualExtensions(
				runtime.editorExtensions(),
				{
					protocolId,
					locale,
					timeZone,
					isReadOnly: () => readOnly,
					actions: (id) => actionsClientOf(runtime, id),
					announce,
					setField: (getPos, key, value) =>
						writeFrontMatterKey(
							editor,
							getPos,
							(index, expected, name, next) =>
								connected.editFrontMatter(index, expected, name, next),
							key,
							value,
						),
				},
				logFailure,
			).then((loaded) => {
				if (!open) return;
				addEach(
					loaded,
					(used) => {
						connected.setPlugins([
							...hostPlugins,
							...used.flatMap(({ value }) => value.plugins ?? []),
						]);
						editor.setProps({
							nodeViews: used.reduce<NodeViews>(
								(views, { plugin, value }) =>
									withNodeViews(views, value.nodeViews ?? {}, (error) =>
										logFailure(plugin, error),
									),
								hostViews,
							),
						});
					},
					logFailure,
				);
			});
		}
		// The diagnostics follow the text, a moment after the last change (the same delay as the source editor).
		let lintTimer: ReturnType<typeof setTimeout> | undefined;
		const schedule = () => {
			clearTimeout(lintTimer);
			lintTimer = setTimeout(() => relint(mounted), 300);
		};
		ytext.observe(schedule);
		schedule();
		const refresh =
			quickFixes === undefined
				? undefined
				: setInterval(() => relint(mounted), FIX_REFRESH_MS);
		return () => {
			open = false;
			clearInterval(refresh);
			clearTimeout(lintTimer);
			ytext.unobserve(schedule);
			live = undefined;
			awareness.off("change", redraw);
			window.removeEventListener("mouseup", release);
			unsubscribe();
			foldsAlive = false;
			unsubscribeFolds();
			editor.destroy();
			if (owned) {
				store.destroy();
			}
		};
	});
</script>

<div class="visual-editor" bind:this={frame}>
	{#if live}
		{const mounted = $derived(live)}
		{#if tagMenu !== undefined}
			{const menu = $derived(tagMenu)}
			<div
				id={tagListId}
				class="visual-tag-menu"
				role="listbox"
				aria-label={m.visual_editor_tags_label()}
				style:top={menu.top}
				style:left={menu.left}
			>
				{#each menu.options as option, index (index)}
					<div
						id="{tagListId}-{index}"
						class={["visual-tag-option", { active: index === menu.active }]}
						role="option"
						tabindex="-1"
						aria-selected={index === menu.active}
						onmousedown={(event) => {
							event.preventDefault();
							acceptTag(mounted, menu, option);
						}}
					>
						{`#${option}`}
					</div>
				{/each}
			</div>
		{/if}
		<div
			class="visual-editor-tools"
			role="toolbar"
			aria-label={m.visual_editor_toolbar()}
			aria-describedby={hintId}
		>
			{#each toolbar as tool (tool.id)}
				<button
					type="button"
					class="visual-tool"
					data-tool
					tabindex={roving.tabindex(tool.id)}
					aria-pressed={tool.id === "internal" ? internalPressed : undefined}
					aria-disabled={readOnly ||
					(tool.id === "internal" && internalInherited)
						? "true"
						: undefined}
					aria-describedby={tool.id === "internal" && internalInherited
						? reasonId
						: undefined}
					onfocus={() => roving.focused(tool.id)}
					onkeydown={roving.onkeydown}
					onclick={() => {
						if (!readOnly) tool.run(mounted);
					}}
				>
					{tool.label}
				</button>
			{/each}
			<button
				bind:this={insertButton}
				type="button"
				class="visual-tool"
				data-tool
				tabindex={roving.tabindex("insert")}
				aria-haspopup="menu"
				aria-disabled={readOnly ? "true" : undefined}
				aria-expanded={menuOpen}
				onfocus={() => roving.focused("insert")}
				onkeydown={roving.onkeydown}
				onclick={() => {
					if (!readOnly) menuOpen = !menuOpen;
				}}
			>
				{m.visual_editor_insert()} ▾
			</button>
			{#if protocolId !== undefined}
				{const slotProps = $derived({
					protocolId,
					editor: "visual" as const,
					canEdit: !readOnly,
					Tool: VisualTool,
					insert: (markdown: string) => {
						if (!readOnly) insertSource(mounted, markdown);
					},
				})}
				<Slot name="editor.toolbar.insert" props={slotProps} />
				<Slot name="editor.toolbar.extra" props={slotProps} />
			{/if}
		</div>
		<p id={hintId} class="visual-editor-hint">{m.visual_editor_hint()}</p>
		{#if internalInherited}
			<p id={reasonId} class="visual-editor-reason">
				{current.inherited
					? m.visual_editor_internal_inherited()
					: m.visual_editor_internal_inherited_item()}
			</p>
		{/if}
		{#if menuOpen}
			<InsertMenu
				{entries}
				{registry}
				insideInternal={insideForInsert}
				label={m.visual_editor_insert_menu()}
				onPick={(entry) => pick(mounted, entry)}
				onClose={() => {
					menuOpen = false;
					insertButton?.focus();
				}}
			/>
		{/if}
		{#if paletteOpen}
			<InsertMenu
				{entries}
				{registry}
				insideInternal={insideForInsert}
				label={m.visual_editor_palette()}
				onPick={(entry) => pick(mounted, entry)}
				onClose={() => {
					paletteOpen = false;
					mounted.view.focus();
				}}
			/>
		{/if}
		{#if pickerOpen}
			<AttachmentPicker
				{attachments}
				{onUpload}
				onPick={(names) => insertImages(mounted, names)}
				onclose={() => {
					pickerOpen = false;
					mounted.view.focus();
				}}
			/>
		{/if}
	{/if}
	<div class="visual-editor-host" bind:this={host}></div>
	{#if popover !== undefined}
		{const open = $derived(popover)}
		<div
			bind:this={popoverBox}
			class="diagnostic-popover"
			role="dialog"
			aria-modal="true"
			tabindex="-1"
			aria-label={m.lintentry_popover_label()}
			style={placement(open)}
			onkeydown={popoverKeydown}
		>
			<DiagnosticEntry
				diagnostic={open.marker.item.diagnostic}
				message={open.marker.item.message}
				availability={open.marker.item.availability}
				canEdit={!readOnly}
				fixes={open.marker.item.fixes}
				onFix={fix}
				onAction={ignore}
				onGoTo={goToText}
			/>
			<Button type="button" color="secondary" onclick={closePopover}>
				{m.lintentry_popover_close()}
			</Button>
		</div>
	{/if}
	<p class="sr-only" role="status" aria-live="polite">{announcement}</p>
</div>

<style>
	.visual-editor {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.visual-editor-tools {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
	}

	.visual-editor-tools :global(.visual-tool) {
		min-width: 24px;
		min-height: 24px;
		padding: 0.125rem 0.375rem;
		border: 1px solid var(--color-border);
		border-radius: 0.25rem;
		background: var(--color-surface);
		color: var(--color-fg);
		font-size: 0.875rem;
		cursor: pointer;
	}

	.visual-editor-tools :global(.visual-tool[aria-pressed="true"]) {
		/* A tint of the surface, so the text keeps its contrast in both themes. */
		background: color-mix(
			in srgb,
			var(--color-primary-600) 15%,
			var(--color-surface)
		);
		font-weight: 600;
	}

	.visual-editor-tools :global(.visual-tool[aria-disabled="true"]) {
		color: var(--color-muted);
		cursor: not-allowed;
	}

	.visual-editor-tools :global(.visual-tool:focus-visible) {
		outline: 2px solid var(--color-primary-600);
		outline-offset: 2px;
	}

	.visual-editor-hint,
	.visual-editor-reason {
		color: var(--color-muted);
		font-size: 0.875rem;
	}

	.visual-editor-host :global(.ProseMirror) {
		min-height: 12rem;
		padding: 0.5rem;
		border: 1px solid var(--color-border);
		border-radius: 0.25rem;
		background: var(--color-surface);
		color: var(--color-fg);
		line-height: 1.5;
	}

	.visual-editor-host :global(.ProseMirror:focus-visible) {
		outline: 2px solid var(--color-primary-600);
		outline-offset: 2px;
	}

	.visual-editor-host :global(.visual-block) {
		position: relative;
		margin: 0.125rem 0;
		padding-inline-start: 0.25rem;
	}

	/* Internal parts: a tint and a left rule; the chip carries the state in text. */
	.visual-editor-host :global(.visual-internal) {
		background: color-mix(
			in srgb,
			var(--color-danger-600) 8%,
			var(--color-surface)
		);
		border-inline-start: 3px solid var(--color-danger-600);
	}

	.visual-editor-host :global(.visual-shorthand-ghost) {
		color: var(--color-muted);
		font-style: italic;
	}

	.visual-editor-host :global(.visual-chip) {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		margin-inline-end: 0.25rem;
		padding: 0 0.375rem;
		border-radius: 0.25rem;
		font-size: 0.75rem;
		line-height: 1.25rem;
	}

	.visual-editor-host :global(.visual-chip-internal) {
		border: 1px solid var(--color-danger-600);
		color: light-dark(var(--color-danger-800), var(--color-danger-400));
	}

	.visual-editor-host :global(.visual-chip-title) {
		border: 1px solid var(--color-border);
		color: var(--color-fg);
	}

	.visual-editor-host :global(.visual-cursor) {
		position: relative;
		display: inline-block;
		width: 0;
		border-inline-start: 2px solid var(--cursor-color);
		pointer-events: none;
	}

	.visual-editor-host :global(.visual-cursor)::after {
		content: attr(aria-label) "";
		position: absolute;
		top: -1.25rem;
		inset-inline-start: -2px;
		padding: 0 0.25rem;
		background: var(--cursor-color);
		color: #fff;
		font-size: 0.75rem;
		white-space: nowrap;
	}

	.visual-editor-host :global(.visual-remote-selection) {
		background-color: color-mix(in srgb, var(--cursor-color) 20%, transparent);
	}

	.visual-editor-host :global(.visual-raw),
	.visual-editor-host :global(.visual-type-body) {
		font-family: ui-monospace, monospace;
		white-space: pre-wrap;
	}

	.visual-editor-host :global(.visual-agenda-controls) {
		display: inline-flex;
		gap: 0.125rem;
		margin-inline-end: 0.25rem;
	}

	.visual-editor-host :global(.visual-agenda-controls button) {
		min-width: 24px;
		min-height: 24px;
	}

	/* Collapsed content: removed from layout and from the accessibility tree (SPEC §7.7). */
	.visual-editor-host :global([hidden]) {
		display: none !important;
	}

	.visual-editor-host :global(.visual-fold-toggle) {
		min-width: 24px;
		min-height: 24px;
		margin-inline-end: 0.25rem;
		border: 1px solid var(--color-border);
		border-radius: 0.25rem;
		background: var(--color-surface);
		color: var(--color-fg);
		cursor: pointer;
	}

	.visual-editor-host :global(.visual-fold-toggle:focus-visible) {
		outline: 2px solid var(--color-primary-600);
		outline-offset: 2px;
	}

	.visual-editor-host :global(.visual-fold-summary) {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem;
		margin: 0.125rem 0 0.25rem;
		color: var(--color-muted);
		font-size: 0.875rem;
	}

	.visual-editor-host :global(.visual-fold-part + .visual-fold-part::before) {
		content: "·";
		margin-inline-end: 0.25rem;
	}

	.visual-editor-host :global(.visual-form) {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 0.75rem;
		margin: 0.25rem 0;
		padding: 0.25rem;
		border: 1px solid var(--color-border);
		border-radius: 0.25rem;
		font-size: 0.875rem;
	}

	.visual-editor-host :global(.visual-field) {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
	}

	/* The label is part of a check box's target, so it is as tall as the controls. */
	.visual-editor-host :global(.visual-field > :is(label, input, select)) {
		display: inline-flex;
		align-items: center;
		min-width: 24px;
		min-height: 24px;
	}

	@media (pointer: coarse) {
		.visual-editor-tools :global(.visual-tool),
		.visual-tag-option,
		.visual-editor-host :global(.visual-fold-toggle),
		.visual-editor-host :global(.visual-agenda-controls button),
		.visual-editor-host :global(.visual-field > :is(label, input, select)) {
			min-width: 44px;
			min-height: 44px;
		}
	}

	.visual-tag-menu {
		position: absolute;
		z-index: 10;
		min-width: 12rem;
		max-height: 16rem;
		overflow-y: auto;
		padding: 0.25rem 0;
		border: 1px solid var(--color-border);
		border-radius: 0.25rem;
		background: var(--color-surface);
		color: var(--color-fg);
		box-shadow: 0 2px 8px rgb(0 0 0 / 0.2);
	}

	.visual-tag-option {
		min-height: 24px;
		padding: 0 0.5rem;
		display: flex;
		align-items: center;
		cursor: pointer;
		user-select: none;
	}

	.visual-tag-option.active {
		background: color-mix(in srgb, var(--color-fg) 15%, var(--color-surface));
		font-weight: 600;
		text-decoration: underline;
	}

	.diagnostic-popover {
		position: absolute;
		z-index: 10;
		width: min(20rem, 100%);
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.25rem;
		padding: 0.5rem;
		border: 1px solid var(--color-border);
		border-radius: 0.25rem;
		background: var(--color-surface);
		color: var(--color-fg);
		box-shadow: 0 2px 8px rgb(0 0 0 / 0.2);
	}

	:global(.diagnostic-marker) {
		min-width: 24px;
		min-height: 24px;
		margin-inline-start: 0.5rem;
		padding: 0 0.375rem;
		border: 1px solid var(--color-border);
		border-radius: 0.25rem;
		background: var(--color-surface);
		color: var(--color-fg);
		font-size: 0.75rem;
		cursor: pointer;
		user-select: none;
	}

	:global(.diagnostic-marker::before) {
		content: attr(data-glyph) " ";
	}

	:global(.diagnostic-marker[data-ignored="true"]) {
		opacity: 0.75;
		font-style: italic;
	}

	@media (pointer: coarse) {
		:global(.diagnostic-marker) {
			min-width: 44px;
			min-height: 44px;
		}
	}
</style>
