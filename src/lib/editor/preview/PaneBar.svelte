<!--
	The pane bar above the panes (SPEC 7.1, 7.4, 7.7): the layout switcher (a per-user setting), View as
	public, and collapse all and expand all. A group of controls, each reachable with Tab; the switcher is
	a native select, so it keeps its arrow keys.
-->
<script lang="ts">
	import { m } from "#lib/i18n/generated/messages.js";
	import type { Layout } from "./layout.ts";

	type Props = {
		layout: Layout;
		publicView: boolean;
		onLayout: (layout: Layout) => void;
		onPublicView: (publicView: boolean) => void;
		onCollapseAll: () => void;
		onExpandAll: () => void;
	};

	let {
		layout,
		publicView,
		onLayout,
		onPublicView,
		onCollapseAll,
		onExpandAll,
	}: Props = $props();

	const uid = $props.id();
	const hintId = `${uid}-hint`;
	const selectId = `${uid}-layout`;

	/** The name of each layout, as the switcher lists it. */
	const NAMES: Record<Layout, () => string> = {
		visual: () => m.layout_visual(),
		source: () => m.layout_source(),
		"source-preview": () => m.layout_source_preview(),
		"visual-source": () => m.layout_visual_source(),
		all: () => m.layout_all(),
	};

	/**
	 * The switcher lists the five layouts only; the server checks the stored value again (the remote
	 * function's schema), and a refused choice is reverted by the page.
	 */
	function chosen(event: Event): void {
		onLayout((event.currentTarget as HTMLSelectElement).value as Layout);
	}
</script>

<div class="pane-bar" role="group" aria-label={m.preview_toolbar()}>
	<label for={selectId}>{m.layout_label()}</label>
	<select id={selectId} class="pane-bar-item" onchange={chosen}>
		<option value="visual" selected={layout === "visual"}>
			{NAMES.visual()}
		</option>
		<option value="source" selected={layout === "source"}>
			{NAMES.source()}
		</option>
		<option value="source-preview" selected={layout === "source-preview"}>
			{NAMES["source-preview"]()}
		</option>
		<option value="visual-source" selected={layout === "visual-source"}>
			{NAMES["visual-source"]()}
		</option>
		<option value="all" selected={layout === "all"}>{NAMES.all()}</option>
	</select>
	<button
		type="button"
		class="pane-bar-item"
		aria-pressed={publicView}
		aria-describedby={hintId}
		onclick={() => onPublicView(!publicView)}
	>
		{m.view_as_public()}
	</button>
	<span id={hintId} class="sr-only">{m.view_as_public_hint()}</span>
	<button type="button" class="pane-bar-item" onclick={onCollapseAll}>
		{m.fold_collapse_all()}
	</button>
	<button type="button" class="pane-bar-item" onclick={onExpandAll}>
		{m.fold_expand_all()}
	</button>
</div>

<style>
	.pane-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		padding: 0.25rem 0;
	}
	.pane-bar-item {
		min-height: 24px;
		min-width: 24px;
		font: inherit;
	}
	button.pane-bar-item {
		padding: 0 0.5rem;
		border: 1px solid currentColor;
		border-radius: 0.25rem;
		background: none;
		color: inherit;
		cursor: pointer;
	}
	button.pane-bar-item[aria-pressed="true"] {
		font-weight: 600;
		text-decoration: underline;
	}
	button.pane-bar-item:focus-visible,
	select:focus-visible {
		outline: 2px solid currentColor;
		outline-offset: 2px;
	}

	@media (pointer: coarse) {
		button.pane-bar-item,
		select.pane-bar-item {
			min-width: 44px;
			min-height: 44px;
		}
	}
</style>
