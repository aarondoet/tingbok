<!--
	The preview pane (SPEC 7.4): the protocol text rendered as a reader sees it, updated 150 ms after the
	last change. Headings collapse with the same fold state as the editing panes; "View as public" shows the
	redacted text with its own folds.
-->
<script lang="ts">
	import type { Component } from "svelte";
	import type * as Y from "@y/y";
	import { m } from "#lib/i18n/generated/messages.js";
	import { labelsOf, summaryTexts } from "#lib/editor/fold-summary.ts";
	import type { FoldStore } from "#lib/editor/fold.svelte.ts";
	import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
	import { displayOf } from "./display.ts";
	import { debounce, PREVIEW_DELAY_MS } from "./debounce.ts";
	import type { PublicFolds } from "./public-folds.svelte.ts";
	import { collapsedIndices, previewRows, shownText } from "./rows.ts";
	import { previewBlocks } from "./render.ts";
	import HastNodes from "./HastNodes.svelte";
	import AgendaItemActions from "#lib/protocols/AgendaItemActions.svelte";
	import BlockView from "./BlockView.svelte";

	/** A plugin's renderer for a block type, mounted with the block's lang, source, attributes and body. */
	type BlockRenderer = Component<{
		lang: string;
		source: string;
		attributes: Readonly<Record<string, unknown>>;
		body: string;
		protocolId: string;
	}>;

	type Props = {
		/** The protocol the text belongs to. */
		protocolId: string;
		/** The protocol's Yjs text. */
		ytext: Y.Node;
		registry: SyntaxRegistry;
		/** The page's locale and the protocol's time zone, for what the plugins show. */
		locale: string;
		timeZone: string;
		/** The page's fold state, shared with the editing panes. */
		folds: FoldStore;
		/** The fold state of the public view. */
		publicFolds: PublicFolds;
		/** Whether the pane shows the public version (`redactInternal`). */
		publicView: boolean;
		/** Whether the user may change the text now (told to what plugins add to an agenda item). */
		canEdit?: boolean;
		/** The plugin renderer of a block type, if one is registered. */
		renderer?: (lang: string) => BlockRenderer | undefined;
	};

	let {
		protocolId,
		ytext,
		registry,
		locale,
		timeZone,
		folds,
		publicFolds,
		publicView,
		canEdit = false,
		renderer,
	}: Props = $props();

	const uid = $props.id();
	const labelOf = $derived(labelsOf(registry));

	/**
	 * The text and the fold offsets the pane renders. Both are read together, so the offsets always belong
	 * to the text: the text is read again 150 ms after a change, and at once after a fold change.
	 */
	let snapshot = $state({ text: "", starts: [] as number[] });

	/** The public text's fold state keeps only the offsets that still start a heading. */
	function refresh(): void {
		const text = ytext.toString();
		snapshot = { text, starts: folds.collapsedStarts() };
		const shown = shownText(text, publicView);
		publicFolds.retain(
			previewBlocks(shown, registry.parseOptions).flatMap((block) =>
				block.kind === "heading" ? [block.start] : [],
			),
		);
	}

	const delayed = debounce(refresh, PREVIEW_DELAY_MS);

	$effect(() => {
		refresh();
		const observer = () => delayed.call();
		ytext.observe(observer);
		const unsubscribe = folds.subscribe(refresh);
		return () => {
			ytext.unobserve(observer);
			unsubscribe();
			delayed.cancel();
		};
	});

	const shown = $derived(shownText(snapshot.text, publicView));
	const collapsed = $derived(
		collapsedIndices(
			shown,
			registry,
			publicView ? [...publicFolds.starts] : snapshot.starts,
		),
	);
	const display = $derived(
		displayOf(registry, { locale, timeZone, inApp: !publicView }),
	);
	const rows = $derived(previewRows(shown, registry, collapsed, display));

	/** Collapses or expands one foldable heading, in the public view or in the editing panes. */
	function toggle(start: number, isCollapsed: boolean): void {
		if (publicView) {
			publicFolds.toggle(start);
			refresh();
		} else {
			folds.setCollapsed(start, !isCollapsed);
		}
	}

	/** The chevron of a toggle: pointing down when expanded, right when collapsed (index: collapsed). */
	const CHEVRONS = ["▾", "▸"] as const;

	/** The id of the block at `index`, for `aria-controls`. */
	function blockId(index: number): string {
		return `${uid}-block-${index}`;
	}

	/** The summary text of a collapsed heading: its hidden parts, separated by middots. */
	function summaryOf(
		summary: NonNullable<(typeof rows)[number]["summary"]>,
	): string {
		return summaryTexts(summary, labelOf).join(" · ");
	}

	/** The toggle's accessible name: which kind of heading, and its title. */
	function toggleLabel(
		level: number,
		title: string,
		isCollapsed: boolean,
	): string {
		const item = level === 2;
		if (isCollapsed) {
			return item
				? m.fold_expand_item({ title })
				: m.fold_expand_subheading({ title });
		}
		return item
			? m.fold_collapse_item({ title })
			: m.fold_collapse_subheading({ title });
	}
</script>

<section
	class="preview-pane"
	aria-label={publicView ? m.preview_label_public() : m.preview_label()}
>
	{#if rows.length === 0}
		<p class="preview-empty">{m.preview_empty()}</p>
	{:else}
		{#each rows as row (row.index)}
			{#if !row.hidden}
				{#if row.block.kind === "heading"}
					{const level = $derived(Math.min(Math.max(row.block.level, 1), 6))}
					<svelte:element this={`h${level}`} class="preview-heading">
						{#if row.foldable}
							<button
								type="button"
								class="preview-toggle"
								aria-expanded={!row.collapsed}
								aria-controls={row.collapsed
									? `${uid}-summary-${row.index}`
									: undefined}
								aria-label={toggleLabel(
									row.block.level,
									row.block.title,
									row.collapsed,
								)}
								onclick={() => toggle(row.block.start, row.collapsed)}
							>
								<span aria-hidden="true">
									{CHEVRONS[Number(row.collapsed)]}
								</span>
								{String(row.block.title)}
							</button>
						{:else}
							{String(row.block.title)}
						{/if}
					</svelte:element>
					{#if row.collapsed && row.summary !== undefined}
						<p id={`${uid}-summary-${row.index}`} class="preview-summary">
							{summaryOf(row.summary)}
							{#if row.summary.internal}
								<span class="preview-chip">
									{m.visual_editor_internal_chip()}
								</span>
							{/if}
						</p>
					{:else if !publicView && row.block.anchor !== undefined}
						<AgendaItemActions
							{protocolId}
							anchor={row.block.anchor}
							title={row.block.title}
							{canEdit}
						/>
					{/if}
				{:else if row.block.kind === "html"}
					<div id={blockId(row.index)} class="preview-html">
						<HastNodes nodes={row.block.nodes} />
					</div>
				{:else if row.block.kind === "block"}
					<BlockView
						id={blockId(row.index)}
						{protocolId}
						block={row.block}
						{renderer}
					/>
				{/if}
			{/if}
		{/each}
	{/if}
</section>

<style>
	.preview-pane {
		padding: 0.5rem;
		overflow: auto;
	}
	.preview-heading {
		margin: 0.5rem 0 0.25rem;
		font-size: 1rem;
	}
	.preview-toggle {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		min-height: 24px;
		min-width: 24px;
		font: inherit;
		text-align: start;
		background: none;
		border: 0;
		color: inherit;
		cursor: pointer;
	}
	.preview-toggle:focus-visible {
		outline: 2px solid currentColor;
		outline-offset: 2px;
	}
	.preview-summary {
		margin: 0 0 0.5rem 1.25rem;
		font-size: 0.875rem;
	}
	.preview-chip {
		margin-inline-start: 0.5rem;
		padding: 0 0.25rem;
		border: 1px solid currentColor;
		border-radius: 0.25rem;
		font-size: 0.75rem;
	}
	.preview-empty {
		font-style: italic;
	}
	@media (prefers-reduced-motion: reduce) {
		.preview-pane {
			scroll-behavior: auto;
		}
	}

	@media (pointer: coarse) {
		.preview-toggle {
			min-width: 44px;
			min-height: 44px;
		}
	}
</style>
