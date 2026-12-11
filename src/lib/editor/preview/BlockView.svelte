<!--
	One block of a registered type in the preview: the plugin's renderer for its lang, or the default view
	(SPEC 4.4) when none is registered.
-->
<script lang="ts">
	import type { Component } from "svelte";
	import type { PreviewBlock } from "./render.ts";
	import DefaultBlock from "./DefaultBlock.svelte";

	/** A plugin's renderer for a block type, mounted with the block's lang, source, attributes and body. */
	type BlockRenderer = Component<{
		lang: string;
		source: string;
		attributes: Readonly<Record<string, unknown>>;
		body: string;
	}>;

	type Block = Extract<PreviewBlock, { kind: "block" }>;

	type Props = {
		id: string;
		block: Block;
		renderer?: (lang: string) => BlockRenderer | undefined;
	};

	let { id, block, renderer }: Props = $props();

	const Renderer = $derived(renderer?.(block.lang) ?? DefaultBlock);
</script>

<div {id} class="preview-block">
	<Renderer
		lang={block.lang}
		source={block.source}
		attributes={block.attributes}
		body={block.body}
	/>
</div>
