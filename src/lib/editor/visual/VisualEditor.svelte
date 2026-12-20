<!--
	The visual editor of one protocol: ProseMirror's view on the bridge's state (ADR 0048, ADR 0050).
	Every change the view makes is a transaction that the bridge writes to the protocol's text, so the
	source editor and the other collaborators see it at once.

	The toolbar is an ARIA toolbar with a roving tab stop: Tab reaches it once, the arrow keys move
	between its buttons. Every button has its text. A live region announces what an action did.
	Typing `/` on an empty line opens the block palette; Tab on a shorthand line expands it.
-->
<script lang="ts">
	import { onMount, tick } from "svelte";
	import { Button } from "@tingbok/plugin-sdk/ui";
	import { Selection } from "@tiptap/pm/state";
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
	import InsertMenu from "./InsertMenu.svelte";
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
	import { nodeViewsFor } from "./nodeviews.ts";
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
		/**
		 * A request to move the cursor to a character offset of the text (the publish dialog's "Go to text").
		 * Each request is a new object, so the same offset can be asked for again.
		 */
		goTo?: { offset: number };
		/** The protocol's attachments; the Insert menu's image entry lists the images among them. */
		attachments?: readonly AttachmentEntry[];
		/** Stores files as attachments and answers the ones stored; absent when the user may not upload. */
		onUpload?: (files: File[]) => Promise<readonly { name: string }[]>;
	};

	let {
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
		goTo,
		attachments = [],
		onUpload,
	}: Props = $props();

	const uid = $props.id();
	const hintId = `${uid}-hint`;
	const reasonId = `${uid}-reason`;
	const messageContext = $derived({ locale, timeZone });

	/** The editor and its bridge, once the editor has mounted. */
	type Mounted = { view: EditorView; bridge: VisualBridge; folds: FoldStore };

	/** The open diagnostic: its marker and where its popover is. */
	type PopoverState = { marker: Marker; top: number; left: number };

	/** The block the selection is in, and what its marks are. */
	type CurrentBlock = {
		index: number;
		type: string;
		internal: boolean;
		own: boolean;
		inherited: boolean;
		empty: boolean;
	};

	let host: HTMLDivElement | undefined = $state();
	/** Set on mount, cleared on unmount: the toolbar and the menus render only while it is set. */
	let live = $state.raw<Mounted | undefined>(undefined);
	let announcement = $state("");
	let menuOpen = $state(false);
	let paletteOpen = $state(false);
	let pickerOpen = $state(false);
	let toolFocus = $state(0);
	let tools: HTMLButtonElement[] = $state([]);
	let current = $state<CurrentBlock>({
		index: 0,
		type: "paragraph",
		internal: false,
		own: false,
		inherited: false,
		empty: true,
	});

	/** The diagnostics now, as the plugin draws them; replaced by `relint`. */
	let markers: Marker[] = [];
	/** The open diagnostic: its marker and where its popover is. */
	let popover = $state.raw<PopoverState | undefined>(undefined);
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
	function readCurrent(view: EditorView): void {
		const { doc, selection } = view.state;
		const index = indexAt(doc, selection.from);
		const node = doc.child(index);
		const own = node.attrs.own === true;
		// A block whose own mark is set is internal too, whatever its scope says.
		const internal = own || node.attrs.internal === true;
		current = {
			index,
			type: node.type.name,
			internal,
			own,
			inherited: internal && !own,
			empty: node.content.size === 0,
		};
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
		readCurrent(view);
		publishCursor(view, bridge);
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

	/** Inserts a block after the block the selection is in. */
	function insertAfterCurrent(mounted: Mounted, source: string): void {
		mounted.bridge.insertBlock(current.index + 1, source);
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
		if (current.inherited) return;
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

	/** Moves an agenda item to an agenda position, and says where it went. */
	function moveAgenda(bridge: VisualBridge, index: number, to: number): void {
		if (bridge.moveAgendaItemTo(index, to)) {
			announce(m.visual_editor_moved({ position: to + 1 }));
		}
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
			insertAfterCurrent(mounted, source);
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
			event.key === "Tab" &&
			!event.shiftKey &&
			!event.ctrlKey &&
			!event.altKey
		) {
			return expandAtCaret(mounted, event);
		}
		return false;
	}

	/** Moves the toolbar's roving tab stop with the arrow keys, Home and End. */
	function onToolKeydown(event: KeyboardEvent, index: number): void {
		const last = toolbar.length;
		let target: number | undefined;
		if (event.key === "ArrowRight") {
			target = index === last ? 0 : index + 1;
		} else if (event.key === "ArrowLeft") {
			target = index === 0 ? last : index - 1;
		} else if (event.key === "Home") {
			target = 0;
		} else if (event.key === "End") {
			target = last;
		}
		if (target !== undefined) {
			event.preventDefault();
			toolFocus = target;
			tools[target]?.focus();
		}
	}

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
			run: (mounted) => insertAfterCurrent(mounted, presetSource("table")),
		},
		{
			id: "rule",
			label: m.visual_editor_rule(),
			run: (mounted) => insertAfterCurrent(mounted, presetSource("rule")),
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
		connected.setPlugins([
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
		]);
		const editor: EditorView = new EditorView(host as HTMLDivElement, {
			state: connected.state,
			editable: () => !readOnly,
			nodeViews: nodeViewsFor({
				registry,
				moveAgendaItem: (index, to) => moveAgenda(connected, index, to),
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
				explicitReminder: (offset) => quickFixes?.explicitReminder(offset),
				protocolSchema: frontMatterSchema,
			}),
			attributes: {
				role: "textbox",
				"aria-multiline": "true",
				"aria-label": m.visual_editor_label(),
				"aria-describedby": hintId,
			},
			handleKeyDown: (_view, event) =>
				onKeydown({ view: editor, bridge: connected, folds: store }, event),
			dispatchTransaction(transaction) {
				connected.dispatch(transaction);
				editor.updateState(connected.state);
				afterChange(editor, connected);
			},
		});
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
		const redraw = () => {
			editor.dispatch(editor.state.tr.setMeta("visual-presence", true));
		};
		awareness.on("change", redraw);
		afterChange(editor, connected);
		live = { view: editor, bridge: connected, folds: store };
		// The diagnostics follow the text, a moment after the last change (the same delay as the source editor).
		let lintTimer: ReturnType<typeof setTimeout> | undefined;
		const mounted: Mounted = { view: editor, bridge: connected, folds: store };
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
			clearInterval(refresh);
			clearTimeout(lintTimer);
			ytext.unobserve(schedule);
			live = undefined;
			awareness.off("change", redraw);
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
		{@const mounted = live}
		<div
			class="visual-editor-tools"
			role="toolbar"
			aria-label={m.visual_editor_toolbar()}
			aria-describedby={hintId}
		>
			{#each toolbar as tool, index (tool.id)}
				<button
					bind:this={tools[index]}
					type="button"
					class="visual-tool"
					tabindex={index === toolFocus ? 0 : -1}
					aria-pressed={tool.id === "internal" ? current.internal : undefined}
					aria-disabled={readOnly ||
					(tool.id === "internal" && current.inherited)
						? "true"
						: undefined}
					aria-describedby={tool.id === "internal" && current.inherited
						? reasonId
						: undefined}
					onfocus={() => {
						toolFocus = index;
					}}
					onkeydown={(event) => onToolKeydown(event, index)}
					onclick={() => {
						if (!readOnly) tool.run(mounted);
					}}
				>
					{tool.label}
				</button>
			{/each}
			<button
				bind:this={tools[toolbar.length]}
				type="button"
				class="visual-tool"
				tabindex={toolbar.length === toolFocus ? 0 : -1}
				aria-haspopup="menu"
				aria-disabled={readOnly ? "true" : undefined}
				aria-expanded={menuOpen}
				onfocus={() => {
					toolFocus = toolbar.length;
				}}
				onkeydown={(event) => onToolKeydown(event, toolbar.length)}
				onclick={() => {
					if (!readOnly) menuOpen = !menuOpen;
				}}
			>
				{m.visual_editor_insert()} ▾
			</button>
		</div>
		<p id={hintId} class="visual-editor-hint">{m.visual_editor_hint()}</p>
		{#if current.inherited}
			<p id={reasonId} class="visual-editor-reason">
				{m.visual_editor_internal_inherited()}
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
					tools[toolbar.length]?.focus();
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
		{@const open = popover}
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

	.visual-tool {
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

	.visual-tool[aria-pressed="true"] {
		background: var(--color-primary-100);
		font-weight: 600;
	}

	.visual-tool[aria-disabled="true"] {
		color: var(--color-muted);
		cursor: not-allowed;
	}

	.visual-tool:focus-visible {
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
		background: var(--color-danger-50, #fef2f2);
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
		color: var(--color-danger-800);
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

	.visual-editor-host :global(.visual-field-assist) {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem;
	}

	.visual-editor-host :global(.visual-field-assist[hidden]) {
		display: none;
	}

	.visual-editor-host :global(.visual-field-action) {
		min-width: 24px;
		min-height: 24px;
		padding: 0 0.5rem;
		border: 1px solid var(--color-control);
		border-radius: 0.25rem;
	}

	@media (pointer: coarse) {
		.visual-tool,
		.visual-editor-host :global(.visual-fold-toggle),
		.visual-editor-host :global(.visual-agenda-controls button),
		.visual-editor-host :global(.visual-field-action) {
			min-width: 44px;
			min-height: 44px;
		}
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
