<!--
	One block of a registered type in the preview: the plugin's renderer for its lang, or the default view
	(SPEC 4.4) when none is registered, and under it what plugins add in the `block.actions:<lang>` slot.
-->
<script lang="ts">
	import type { Component } from "svelte";
	import Slot from "#lib/plugin-runtime/client/Slot.svelte";
	import type { PreviewBlock } from "./render.ts";
	import DefaultBlock from "./DefaultBlock.svelte";

	/** A plugin's renderer for a block type, mounted with the block's lang, source, attributes and body. */
	type BlockRenderer = Component<{
		lang: string;
		source: string;
		attributes: Readonly<Record<string, unknown>>;
		body: string;
		protocolId: string;
	}>;

	type Block = Extract<PreviewBlock, { kind: "block" }>;

	type Props = {
		id: string;
		/** The protocol the block belongs to: a renderer that reads live data asks the server about it. */
		protocolId: string;
		block: Block;
		renderer?: (lang: string) => BlockRenderer | undefined;
	};

	let { id, protocolId, block, renderer }: Props = $props();

	const Renderer = $derived(renderer?.(block.lang) ?? DefaultBlock);
</script>

<div {id} class="preview-block">
	<Renderer
		lang={block.lang}
		source={block.source}
		attributes={block.attributes}
		body={block.body}
		{protocolId}
	/>
	<Slot
		name={`block.actions:${block.lang}`}
		props={{
			protocolId,
			lang: block.lang,
			source: block.source,
			attributes: block.attributes,
			body: block.body,
		}}
	/>
</div>
