<!--
	The pane bar above the panes (SPEC 7.1, 7.4, 7.7): the layout switcher (a per-user setting), View as
	public, and collapse all and expand all. A group of controls, each reachable with Tab; the switcher is
	a native select, so it keeps its arrow keys.
-->
<script lang="ts">
	import { m } from "#lib/i18n/generated/messages.js";
	import { LAYOUTS, isLayout, type Layout } from "./layout.ts";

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
	function nameOf(name: Layout): string {
		switch (name) {
			case "visual":
				return m.layout_visual();
			case "source":
				return m.layout_source();
			case "source-preview":
				return m.layout_source_preview();
			case "visual-source":
				return m.layout_visual_source();
			case "all":
				return m.layout_all();
		}
	}

	/** The switcher's value from the DOM: only one of the five layouts is passed on. */
	function chosen(event: Event): void {
		const value = (event.currentTarget as HTMLSelectElement).value;
		if (isLayout(value)) onLayout(value);
	}
</script>

<div class="pane-bar" role="group" aria-label={m.preview_toolbar()}>
	<label class="pane-bar-item" for={selectId}>{m.layout_label()}</label>
	<select id={selectId} class="pane-bar-item" value={layout} onchange={chosen}>
		{#each LAYOUTS as name (name)}
			<option value={name}>{nameOf(name)}</option>
		{/each}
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
</style>
