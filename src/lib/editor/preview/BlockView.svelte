<!--
	One block of a registered type in the preview: the plugin's renderer for its lang, or the default view
	(SPEC 4.4) when none is registered, and under it what plugins add in the `block.actions:<lang>` slot.
-->
<script lang="ts">
	import { PluginScope, Slot } from "@tingbok/plugin-sdk/client";
	import type { BlockRenderer } from "#lib/plugin-runtime/client/runtime.ts";
	import type { PreviewBlock } from "./render.ts";
	import DefaultBlock from "./DefaultBlock.svelte";

	type Block = Extract<PreviewBlock, { kind: "block" }>;

	type Props = {
		id: string;
		/** The protocol the block belongs to: a renderer that reads live data asks the server about it. */
		protocolId: string;
		block: Block;
		renderer?: (lang: string) => BlockRenderer | undefined;
	};

	let { id, protocolId, block, renderer }: Props = $props();

	const found = $derived(renderer?.(block.lang));
</script>

<div {id} class="preview-block">
	{#if found}
		{@const Renderer = found.component}
		<PluginScope plugin={found.plugin}>
			<Renderer
				lang={block.lang}
				source={block.source}
				attributes={block.attributes}
				body={block.body}
				{protocolId}
			/>
		</PluginScope>
	{:else}
		<DefaultBlock lang={block.lang} body={block.body} />
	{/if}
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
