<!--
	Renders a sanitised hast tree as Svelte nodes (no HTML string is inserted). The sanitiser of render.ts
	has already removed what is not allowed; this component only maps the nodes to elements and text.
-->
<script lang="ts">
	import type { RootContent } from "hast";
	import { attributesOf } from "./attributes.ts";
	import HastNodes from "./HastNodes.svelte";

	type Props = { nodes: readonly RootContent[] };

	let { nodes }: Props = $props();
</script>

{#each nodes as node, index (index)}
	{#if node.type === "text"}{node.value}{:else if node.type === "element"}<svelte:element
			this={node.tagName}
			{...attributesOf(node)}
		>
			<HastNodes nodes={node.children} />
		</svelte:element>{/if}
{/each}
