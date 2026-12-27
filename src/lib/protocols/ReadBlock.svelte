<!--
	A plugin's block on the read-only and the public page of a protocol: the view its plugin registered
	(`ui.render(lang, Editor, { view })`), with the data its server loaded, or the block's plain form.
-->
<script lang="ts">
	import { getContext } from "svelte";
	import { PluginScope, RUNTIME_CONTEXT } from "@tingbok/plugin-sdk/client";
	import type { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
	import type { BlockItem } from "./outline.ts";
	import PlainBlock from "./PlainBlock.svelte";

	type Props = {
		block: BlockItem;
		protocolId: string;
		version: "public" | "internal";
	};

	let { block, protocolId, version }: Props = $props();

	const runtime = getContext<ClientRuntime | undefined>(RUNTIME_CONTEXT);
	const view = $derived(block.plain ? undefined : runtime?.view(block.lang));
</script>

{#snippet plain()}
	<PlainBlock
		lang={block.lang}
		attributes={block.attributes}
		body={block.body}
	/>
{/snippet}

{#if view}
	{@const View = view.component}
	<PluginScope plugin={view.plugin}>
		<svelte:boundary>
			<View
				lang={block.lang}
				attributes={block.attributes}
				body={block.body}
				data={block.data}
				{protocolId}
				{version}
			/>
			{#snippet failed()}
				{@render plain()}
			{/snippet}
		</svelte:boundary>
	</PluginScope>
{:else}
	{@render plain()}
{/if}
