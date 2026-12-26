/*
 * The source editor: CodeMirror 6 on one protocol's Yjs text. It shows the Markdown dialect, the
 * diagnostics of the protocol in the gutter and the panel, autocompletion, the shorthand of a line
 * (ghost preview, Tab), the collaborators' cursors and, on request, who wrote which text.
 *
 * The editor does not own the connection: the caller connects the document and the awareness (see
 * `connectProtocol`). Its edits and the undo manager's are Yjs transactions of the editor's origin,
 * and the connection sends them.
 */
import {
	autocompletion,
	type CompletionSource,
} from "@codemirror/autocomplete";
import { markdown } from "@codemirror/lang-markdown";
import { defaultKeymap } from "@codemirror/commands";
import {
	Compartment,
	EditorSelection,
	EditorState,
	type Extension,
} from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { linter, lintGutter } from "@codemirror/lint";
import { yCollab, yUndoManagerKeymap, ySyncAnnotation } from "@y/codemirror";
import * as Y from "@y/y";
import type { Awareness } from "@y/protocols/awareness";
import { pageNonce } from "#lib/csp.ts";
import type { LintOptions } from "#lib/syntax/lint.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { Temporal } from "#lib/time/temporal.ts";
import {
	type AuthorSpan,
	authorshipExtension,
	authorshipMarks,
	setAuthorship,
} from "./authorship.ts";
import { blockNameSource, wikiIdSource } from "./autocomplete.ts";
import { createEntryRenderer } from "./entries.ts";
import { asksForLint, editorDiagnosticsOf, relint } from "./lint.ts";
import { diagnosticItems } from "../diagnostics/items.ts";
import { FIX_REFRESH_MS } from "../diagnostics/quickfixes.ts";
import type { QuickFixes } from "../diagnostics/quickfixes.ts";
import { bindPanel, createProblemsPanel } from "./problems-panel.ts";
import { shorthandExtension } from "./shorthand-view.ts";
import { foldExtension } from "./folding.ts";
import { createFoldStore, type FoldStore } from "../fold.svelte.ts";
import { blocksOf } from "../bridge/projection.ts";
import { labelsOf } from "../fold-summary.ts";
import { type AgendaLock, refusesAgendaChange } from "../agenda-lock.ts";
import { m } from "#lib/i18n/generated/messages.js";

/** The Yjs text of a protocol (the room's `source` text) and its awareness. */
export type SourceText = Y.Node;

export type SourceEditorOptions = {
	parent: HTMLElement;
	ytext: SourceText;
	awareness: Awareness;
	/**
	 * The undo manager of the session (`createSessionUndo`), shared with the visual editor. The
	 * binding tracks its own origin in it while the editor exists. One is made when none is given.
	 */
	undoManager?: Y.UndoManager;
	registry: SyntaxRegistry;
	/** The lint options of the protocol; their context also gives the locale and the zone. */
	lint: LintOptions;
	/** The accessible name of the text area. */
	label: string;
	/** The id of the element that describes the text area (its usage hint). */
	describedBy?: string;
	/** Who this editor's user is, as the collaborators see the cursor. */
	user: { name: string; color: string };
	/** Further completion sources (`@person`, `#tag`, …) from the caller. */
	completionSources?: CompletionSource[];
	/** Tells the user what happened; a live region shows it. */
	announce: (message: string) => void;
	/**
	 * The quick fixes of the protocol: each diagnostic then lists its fixes first. Lint runs again every
	 * minute, so a fix that depends on the time stays current.
	 */
	quickFixes?: QuickFixes;
	/** Told the number of problems after each lint run. */
	onProblems?: (count: number) => void;
	/**
	 * The page's fold state, shared with the other panes of the page. The editor makes its own when none
	 * is given, and destroys only the store it made.
	 */
	folds?: FoldStore;
	/** The prefix of the ids of the summaries in this editor; unique on the page. */
	foldIdPrefix?: string;
	/**
	 * The text cannot be changed: no typing, no undo, no shorthand expansion. The collaborators' edits still
	 * arrive. Changed later with `setReadOnly`.
	 */
	readOnly?: boolean;
	/** The agenda lock of this user: a change of a locked agenda's headings or their order is refused here. */
	agendaLock?: AgendaLock;
	/**
	 * Called with the image files of a paste or a drop. It stores them and answers the Markdown to
	 * insert at the cursor (`![](name)` lines), or nothing when the upload failed. Without it, files are
	 * handled by the browser as usual.
	 */
	onImageFiles?: (files: File[]) => Promise<string | undefined>;
};

export type SourceEditor = {
	readonly view: EditorView;
	/** Marks the text by its authors. */
	showAuthorship(spans: readonly AuthorSpan[]): void;
	hideAuthorship(): void;
	/** Opens the panel that lists the problems, with the focus in it. */
	openProblems(): void;
	/** Moves the cursor to a character offset, brings it into view and focuses the text. */
	goTo(offset: number): void;
	/** Inserts Markdown as a block of its own after the block the cursor is in, unless the text is read-only. */
	insertBlock(markdown: string): void;
	/** Replaces what plugins add to the editor. */
	setPluginExtensions(extensions: readonly Extension[]): void;
	/** Makes the text read-only, or writable again. */
	setReadOnly(readOnly: boolean): void;
	/** Sets the agenda lock of this user (see `agendaLock`). */
	setAgendaLock(lock: AgendaLock | undefined): void;
	destroy(): void;
};

/** The extensions that make the editor read-only or writable. */
function readOnlyExtensions(readOnly: boolean) {
	return [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)];
}

/**
 * The undo keys of the session, which do nothing while the editor is read-only: the undo manager
 * would change the text itself, past the read-only state.
 */
function undoKeys(): typeof yUndoManagerKeymap {
	return yUndoManagerKeymap.map((binding) => ({
		...binding,
		run: (view) => !view.state.readOnly && binding.run!(view),
	}));
}

/** The image files of a clipboard or a drag, in order. */
export function imageFilesOf(data: DataTransfer | null): File[] {
	return [...(data?.files ?? [])].filter((file) =>
		file.type.startsWith("image/"),
	);
}

/**
 * Pasting or dropping image files hands them to `onImageFiles` and inserts the Markdown it answers
 * where the cursor (or the drop) is. Other pastes and drops are left alone.
 */
function imageFileHandlers(
	onImageFiles: SourceEditorOptions["onImageFiles"],
): Extension {
	if (onImageFiles === undefined) return [];
	const handle = (
		event: Event,
		view: EditorView,
		data: DataTransfer | null,
		at?: number,
	): boolean => {
		const files = imageFilesOf(data);
		if (files.length === 0 || view.state.readOnly) return false;
		event.preventDefault();
		const position = at ?? view.state.selection.main.head;
		void onImageFiles(files).then((markdown) => {
			if (markdown === undefined) return;
			const insert = Math.min(position, view.state.doc.length);
			view.dispatch({
				changes: { from: insert, insert: markdown },
				selection: { anchor: insert + markdown.length },
			});
		});
		return true;
	};
	return EditorView.domEventHandlers({
		paste: (event, view) => handle(event, view, event.clipboardData),
		drop: (event, view) =>
			handle(
				event,
				view,
				event.dataTransfer,
				// With `precise` off the nearest position is answered, so it is never missing.
				view.posAtCoords({ x: event.clientX, y: event.clientY }, false),
			),
	});
}

/** Creates the editor in `parent` on the protocol's text. */
export function createSourceEditor(options: SourceEditorOptions): SourceEditor {
	const { ytext, awareness, registry, lint } = options;
	const undoManager = options.undoManager ?? new Y.UndoManager(ytext);
	const owned = options.folds === undefined;
	const folds = options.folds ?? createFoldStore(ytext, registry);
	awareness.setLocalStateField("user", options.user);
	const readOnlyState = new Compartment();
	const pluginState = new Compartment();
	let readOnlyNow = options.readOnly ?? false;
	let agendaLockNow = options.agendaLock;
	let lastItems: ReturnType<typeof diagnosticItems> = [];
	const entries = createEntryRenderer({
		view: () => view,
		host: { ytext, registry, origin: {}, undoManager },
		canEdit: () => !readOnlyNow,
		announce: options.announce,
		quickFixes: options.quickFixes,
	});
	const panel = createProblemsPanel(() => view, entries);
	const view = new EditorView({
		parent: options.parent,
		state: EditorState.create({
			doc: ytext.toString(),
			extensions: [
				// The page's nonce for the styles CodeMirror adds (SPEC §12.3: the policy refuses others).
				EditorView.cspNonce.of(pageNonce()),
				yCollab(ytext, awareness, { undoManager }),
				readOnlyState.of(readOnlyExtensions(options.readOnly ?? false)),
				// A typed change of a locked agenda's structure is refused and said. Changes from the
				// collaborators are kept whatever they do: the server has already checked them.
				EditorState.transactionFilter.of((tr) => {
					if (!tr.docChanged || tr.annotation(ySyncAnnotation) !== undefined) {
						return tr;
					}
					const refused = refusesAgendaChange(
						agendaLockNow,
						tr.startState.doc.toString(),
						tr.newDoc.toString(),
					);
					if (!refused) return tr;
					options.announce(m.agenda_lock_refused());
					return [];
				}),
				keymap.of(undoKeys()),
				keymap.of(defaultKeymap),
				keymap.of([
					{
						key: "Mod-Shift-m",
						run: () => {
							panel.open();
							return true;
						},
					},
				]),
				panel.extension,
				markdown(),
				EditorView.lineWrapping,
				imageFileHandlers(options.onImageFiles),
				EditorView.contentAttributes.of({
					"aria-label": options.label,
					...(options.describedBy === undefined
						? {}
						: { "aria-describedby": options.describedBy }),
				}),
				lintGutter(),
				linter(
					(editor) => {
						const text = editor.state.doc.toString();
						lastItems = diagnosticItems(text, lint, options.quickFixes);
						panel.update(lastItems, text, !readOnlyNow);
						entries.prune();
						return editorDiagnosticsOf(
							lastItems,
							text,
							lint,
							options.onProblems,
							(item) => entries.render({ current: item }),
						);
					},
					{ delay: 300, needsRefresh: asksForLint },
				),
				autocompletion({
					override: [
						blockNameSource(registry),
						wikiIdSource,
						...(options.completionSources ?? []),
					],
				}),
				shorthandExtension({
					registry,
					context: () => ({
						locale: lint.context.locale,
						timeZone: lint.context.timeZone,
						now: Temporal.Now.instant(),
					}),
					announce: options.announce,
					undoManager,
				}),
				authorshipExtension(),
				foldExtension({
					store: folds,
					registry,
					idPrefix: options.foldIdPrefix ?? "source-fold",
					labelOf: labelsOf(registry),
					announce: options.announce,
				}),
				pluginState.of([]),
			],
		}),
	});
	bindPanel(view, panel);
	// Time fixes (a relative date becomes the date of today) change with the clock.
	const refresh =
		options.quickFixes === undefined
			? undefined
			: setInterval(() => relint(view), FIX_REFRESH_MS);
	return {
		view,
		showAuthorship(spans) {
			view.dispatch({
				effects: setAuthorship.of(
					authorshipMarks(spans, view.state.doc.length, lint.context),
				),
			});
		},
		hideAuthorship() {
			view.dispatch({ effects: setAuthorship.of(null) });
		},
		openProblems() {
			panel.open();
		},
		goTo(offset) {
			const at = Math.min(Math.max(offset, 0), view.state.doc.length);
			view.dispatch({
				selection: EditorSelection.cursor(at),
				scrollIntoView: true,
			});
			view.focus();
		},
		insertBlock(source) {
			if (view.state.readOnly) return;
			const text = view.state.doc.toString();
			const blocks = blocksOf(text, registry);
			const { head } = view.state.selection.main;
			const next = blocks.find((block) => block.start > head);
			// An empty text counts as one empty block.
			const from = next?.start ?? blocks.at(-1)!.end;
			const before = next || from === 0 ? "" : "\n\n";
			view.dispatch({
				changes: {
					from,
					insert: `${before}${source}${next ? "\n\n" : ""}`,
				},
				selection: { anchor: from + before.length + source.length },
				scrollIntoView: true,
			});
			view.focus();
		},
		setPluginExtensions(extensions) {
			view.dispatch({ effects: pluginState.reconfigure([...extensions]) });
		},
		setAgendaLock(lock) {
			agendaLockNow = lock;
		},
		setReadOnly(readOnly) {
			const changed = readOnly !== readOnlyNow;
			readOnlyNow = readOnly;
			view.dispatch({
				effects: readOnlyState.reconfigure(readOnlyExtensions(readOnly)),
			});
			// The entries show their actions only to those who may edit.
			if (changed) {
				relint(view);
			}
		},
		destroy() {
			clearInterval(refresh);
			entries.destroy();
			view.destroy();
			if (owned) {
				folds.destroy();
			}
		},
	};
}
