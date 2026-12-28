<!--
	The source editor of one protocol (CodeMirror 6 on the protocol's Yjs text, with the collaborators'
	cursors). The toolbar toggles the authorship marks and opens the problems panel; a usage hint says
	that Tab expands a shorthand line; a live region announces expansions and their failures. Every
	control is a button with its text, so the editor is operable from the keyboard alone.
-->
<script lang="ts">
	import { getContext, onMount } from "svelte";
	import type { CompletionSource } from "@codemirror/autocomplete";
	import type { Awareness } from "@y/protocols/awareness";
	import type * as Y from "@y/y";
	import { Button } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { QuickFixes } from "../diagnostics/quickfixes.ts";
	import type { LintOptions } from "#lib/syntax/lint.ts";
	import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
	import type { FoldStore } from "../fold.svelte.ts";
	import type { AgendaLock } from "../agenda-lock.ts";
	import { type AuthorSpan, authorLegend } from "./authorship.ts";
	import {
		actionsClientOf,
		RUNTIME_CONTEXT,
		Slot,
	} from "@tingbok/plugin-sdk/client";
	import type { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
	import { addEach, loadSourceExtensions, logFailure } from "../extensions.ts";
	import SourceTool from "./SourceTool.svelte";
	import {
		createSourceEditor,
		type SourceEditor,
		type SourceText,
	} from "./editor.ts";

	type Props = {
		/** The protocol being edited; without it the toolbar has no tools of plugins. */
		protocolId?: string;
		/** The protocol's Yjs text. */
		ytext: SourceText;
		/** The awareness of the room: the collaborators' cursors and presence. */
		awareness: Awareness;
		registry: SyntaxRegistry;
		/** The protocol's lint options; their context gives the locale and the time zone. */
		lint: LintOptions;
		/** The protocol's quick fixes; the diagnostics list their fixes first. */
		quickFixes?: QuickFixes;
		/** This user, as the collaborators see the cursor. */
		user: { name: string; color: string };
		/** The authorship of the current text; without it the toggle is not shown. */
		loadAuthorship?: () => Promise<AuthorSpan[]>;
		/** Further completion sources from the caller. */
		completionSources?: CompletionSource[];
		undoManager?: Y.UndoManager;
		/** The page's fold state, shared with the other panes; the editor makes its own when none is given. */
		folds?: FoldStore;
		/** The text cannot be changed here (the user may only read, or the protocol is published). */
		readOnly?: boolean;
		/**
		 * The agenda lock of this user: while the agenda is locked and the user may not override it, a typed
		 * change of its headings or their order is refused. Changed whenever it changes.
		 */
		agendaLock?: AgendaLock;
		/** Stores pasted or dropped images and answers the Markdown that refers to them. */
		onImageFiles?: (files: File[]) => Promise<string | undefined>;
		/**
		 * A request to move the cursor to a character offset (the publish dialog's "Go to text"). Each
		 * request is a new object, so the same offset can be asked for again.
		 */
		goTo?: { offset: number };
	};

	let {
		protocolId,
		ytext,
		awareness,
		registry,
		lint,
		quickFixes,
		user,
		loadAuthorship,
		completionSources,
		undoManager,
		folds,
		readOnly = false,
		agendaLock,
		onImageFiles,
		goTo,
	}: Props = $props();

	const uid = $props.id();
	const hintId = `${uid}-hint`;
	let host: HTMLDivElement | undefined = $state();
	let editor: SourceEditor | undefined = $state();
	let announcement = $state("");
	const announce = (message: string) => {
		announcement = message;
	};
	const runtime = getContext<ClientRuntime | undefined>(RUNTIME_CONTEXT);
	let problems = $state(0);
	let authorship = $state<AuthorSpan[] | null>(null);
	let authorshipBusy = $state(false);
	/** The last loaded legend; hiding the authorship only hides it, so a reload updates its rows in place. */
	let legend = $state<ReturnType<typeof authorLegend>>([]);

	onMount(() => {
		const created = createSourceEditor({
			parent: host as HTMLDivElement,
			ytext,
			awareness,
			registry,
			lint,
			quickFixes,
			label: m.source_editor_label(),
			describedBy: hintId,
			user,
			completionSources,
			undoManager,
			folds,
			readOnly,
			agendaLock,
			onImageFiles,
			foldIdPrefix: `${uid}-source-fold`,
			announce,
			onProblems: (count) => {
				problems = count;
			},
		});
		editor = created;
		let open = true;
		if (protocolId !== undefined && runtime !== undefined) {
			void loadSourceExtensions(
				runtime.editorExtensions(),
				{
					protocolId,
					locale: lint.context.locale,
					timeZone: lint.context.timeZone,
					isReadOnly: () => readOnly,
					actions: (id) => actionsClientOf(runtime, id),
					announce,
				},
				logFailure,
			).then((loaded) => {
				if (!open) return;
				addEach(
					loaded,
					(used) => created.setPluginExtensions(used.map(({ value }) => value)),
					logFailure,
				);
			});
		}
		return () => {
			open = false;
			created.destroy();
		};
	});

	// A request to go to a place in the text moves the cursor there.
	$effect(() => {
		const request = goTo;
		if (request !== undefined) editor?.goTo(request.offset);
	});

	// The read-only state follows the room: a publish elsewhere or a refused change makes the text read-only.
	$effect(() => {
		editor?.setReadOnly(readOnly);
	});

	$effect(() => {
		editor?.setAgendaLock(agendaLock);
	});

	/** Shows the authorship of the text, or hides it when it is shown. */
	async function toggleAuthorship(
		load: () => Promise<AuthorSpan[]>,
		current: SourceEditor,
	): Promise<void> {
		if (authorship !== null) {
			current.hideAuthorship();
			authorship = null;
			return;
		}
		authorshipBusy = true;
		try {
			const spans = await load();
			authorship = spans;
			legend = authorLegend(spans);
			current.showAuthorship(spans);
		} finally {
			authorshipBusy = false;
		}
	}
</script>

<div class="source-editor">
	<div
		class="source-editor-tools"
		role="group"
		aria-label={m.source_editor_toolbar()}
	>
		{#if editor !== undefined}
			{const current = $derived(editor)}
			{const slotProps = $derived({
				editor: "source" as const,
				canEdit: !readOnly,
				Tool: SourceTool,
				insert: (markdown: string) => current.insertBlock(markdown),
			})}
			{#if protocolId !== undefined}
				<Slot
					name="editor.toolbar.insert"
					props={{ protocolId, ...slotProps }}
				/>
			{/if}
			{#if loadAuthorship !== undefined}
				{const load = $derived(loadAuthorship)}
				<Button
					type="button"
					color="secondary"
					aria-pressed={authorship !== null}
					disabled={authorshipBusy}
					onclick={() => toggleAuthorship(load, current)}
				>
					{authorship === null
						? m.source_editor_authorship_show()
						: m.source_editor_authorship_hide()}
				</Button>
			{/if}
			<Button
				type="button"
				color="secondary"
				onclick={() => current.openProblems()}
			>
				{m.source_editor_problems({ count: problems })}
			</Button>
			{#if protocolId !== undefined}
				<Slot
					name="editor.toolbar.extra"
					props={{ protocolId, ...slotProps }}
				/>
			{/if}
		{/if}
	</div>
	<p id={hintId} class="source-editor-hint">{m.source_editor_expand_hint()}</p>
	<ul
		class="source-editor-legend"
		aria-label={m.source_editor_authorship_legend()}
		hidden={authorship === null}
	>
		{#each legend as entry, index (index)}
			<li>
				<span
					class={["source-editor-swatch", entry.className]}
					aria-hidden="true"
				></span>{entry.author}
			</li>
		{/each}
	</ul>
	<div class="source-editor-host" bind:this={host}></div>
	<p class="sr-only" role="status" aria-live="polite">{announcement}</p>
</div>

<style>
	.source-editor {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.source-editor-tools {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
	}

	.source-editor-hint {
		color: var(--color-muted);
		font-size: 0.875rem;
	}

	.source-editor-legend {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem 1rem;
		font-size: 0.875rem;
	}

	/* The swatch is a short rule in the author's style: its meaning is also the author's name. */
	.source-editor-swatch {
		display: inline-block;
		width: 1.5em;
		margin-inline-end: 0.25rem;
		vertical-align: middle;
		border-bottom: 2px solid;
	}

	.source-editor-host :global(.cm-editor) {
		border: 1px solid var(--color-border);
		border-radius: 0.25rem;
		background: var(--color-surface);
		color: var(--color-fg);
	}

	.source-editor-host :global(.cm-editor.cm-focused) {
		outline: 2px solid var(--color-primary-600);
		outline-offset: 2px;
	}

	.source-editor-host :global(.cm-content) {
		font-family: ui-monospace, monospace;
		min-height: 12rem;
		caret-color: var(--color-fg);
	}

	/* CodeMirror's own colours are for a light page only; these follow the theme. */
	.source-editor-host :global(.cm-gutters) {
		border-color: var(--color-border);
		background: var(--color-surface);
		color: var(--color-muted);
	}

	.source-editor-host :global(.cm-tooltip) {
		border-color: var(--color-border);
		background: var(--color-surface);
		color: var(--color-fg);
	}

	/* The summary of a collapsed section, as in the visual editor. */
	.source-editor-host :global(.visual-fold-summary) {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem;
		color: var(--color-muted);
		font-size: 0.875rem;
	}

	.source-editor-host :global(.visual-chip-internal) {
		padding: 0 0.375rem;
		border: 1px solid var(--color-danger-600);
		border-radius: 0.25rem;
		color: light-dark(var(--color-danger-800), var(--color-danger-400));
		font-size: 0.75rem;
	}

	.source-editor-host :global(.visual-fold-part + .visual-fold-part::before) {
		content: "·";
		margin-inline-end: 0.25rem;
	}

	.source-editor-host :global(.cm-shorthand-ghost) {
		color: var(--color-muted);
		font-style: italic;
	}

	.source-editor-host :global(.source-fold-toggle) {
		min-width: 24px;
		min-height: 24px;
		cursor: pointer;
	}

	/* Six author styles: a colour and an underline pattern, so no author is told apart by colour alone. */
	.source-editor-host :global(.cm-author-0),
	.source-editor-swatch.cm-author-0 {
		text-decoration: underline solid var(--color-primary-600) 2px;
		border-bottom-style: solid;
		border-bottom-color: var(--color-primary-600);
	}

	.source-editor-host :global(.cm-author-1),
	.source-editor-swatch.cm-author-1 {
		text-decoration: underline dashed var(--color-danger-600) 2px;
		border-bottom-style: dashed;
		border-bottom-color: var(--color-danger-600);
	}

	.source-editor-host :global(.cm-author-2),
	.source-editor-swatch.cm-author-2 {
		text-decoration: underline dotted var(--color-primary-800) 2px;
		border-bottom-style: dotted;
		border-bottom-color: var(--color-primary-800);
	}

	.source-editor-host :global(.cm-author-3),
	.source-editor-swatch.cm-author-3 {
		text-decoration: underline double var(--color-danger-800) 3px;
		border-bottom-style: double;
		border-bottom-color: var(--color-danger-800);
	}

	.source-editor-host :global(.cm-author-4),
	.source-editor-swatch.cm-author-4 {
		text-decoration: underline wavy var(--color-primary-400) 2px;
		border-bottom-style: solid;
		border-bottom-color: var(--color-primary-400);
	}

	.source-editor-host :global(.cm-author-5),
	.source-editor-swatch.cm-author-5 {
		text-decoration: underline dashed var(--color-muted) 2px;
		border-bottom-style: dashed;
		border-bottom-color: var(--color-muted);
	}

	/* The problems panel (problems-panel.ts), whose elements CodeMirror places in the editor. */
	:global(.source-problems) {
		max-height: 16rem;
		overflow: auto;
		padding: 0.25rem;
		background: var(--color-surface);
		color: var(--color-fg);
	}

	:global(.source-problems-header) {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}

	:global(.source-problems-heading) {
		margin: 0;
		font-size: 0.875rem;
		font-weight: 600;
	}

	:global(.source-problems-list) {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	:global(.source-problems-list > li) {
		padding: 0.25rem 0;
		border-top: 1px solid var(--color-border);
	}

	:global(.source-problems-close) {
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

	@media (pointer: coarse) {
		.source-editor-host :global(.source-fold-toggle),
		:global(.source-problems-close) {
			min-width: 44px;
			min-height: 44px;
		}
	}
</style>
