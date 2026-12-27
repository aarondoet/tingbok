<!--
	Renders a sanitised hast tree as Svelte nodes (no HTML string is inserted). The sanitiser of render.ts
	has already removed what is not allowed; this component only maps the nodes to elements and text.
	An image shows the attachment it names, loaded through the protocol's attachment route (the base path
	comes from the page's context); an image with an external source, or on a page without attachments,
	shows its alternative text instead and is never fetched.
	A link that is not part of a sentence (alone in a paragraph, a list item or a table cell) gets the minimum
	target size of the pointer.
-->
<script lang="ts">
	import { getContext } from "svelte";
	import type { RootContent, Text } from "hast";
	import { Icon } from "@tingbok/plugin-sdk/ui";
	import { ATTACHMENT_BASE, imageSource } from "#lib/attachments.ts";
	import { attributesOf, STATUS_CLASS } from "./attributes.ts";
	import HastNodes from "./HastNodes.svelte";

	type Props = {
		nodes: readonly RootContent[];
		/** The nodes are inside an inline element that has text beside it. */
		inSentence?: boolean;
	};

	let { nodes, inSentence = false }: Props = $props();

	/** The inline elements a sentence goes on in. */
	const INLINE = new Set(["a", "code", "del", "em", "span", "strong"]);
	const sentence = $derived(
		inSentence ||
			nodes.some(
				(node) => node.type === "text" && /[\p{L}\p{N}]/u.test(node.value),
			),
	);
	const base = getContext<string | undefined>(ATTACHMENT_BASE);

	/** The image's own attributes with the source resolved, or undefined when it is not shown. */
	function imageOf(node: Extract<RootContent, { type: "element" }>) {
		const attributes = attributesOf(node);
		const src = typeof attributes.src === "string" ? attributes.src : "";
		const resolved = base === undefined ? undefined : imageSource(src, base);
		return resolved === undefined
			? undefined
			: { ...attributes, src: resolved };
	}
</script>

{#each nodes as node, index (index)}
	{#if node.type === "element" && node.tagName === "img"}
		{const image = $derived(imageOf(node))}
		{#if image}
			<img
				{...image}
				alt={String(node.properties.alt ?? "")}
				class="h-auto max-w-full"
			/>
		{:else}
			<span>{node.properties.alt ?? ""}</span>
		{/if}
	{:else if node.type === "element" && attributesOf(node).class === STATUS_CLASS}
		<!-- A task's status: the icon beside its label. -->
		<span
			class="inline-flex items-center gap-1 rounded-sm bg-fg/5 px-1 text-sm"
		>
			{#if node.properties.dataIcon !== undefined}
				<Icon name={String(node.properties.dataIcon)} />
			{/if}
			<HastNodes nodes={node.children} inSentence />
		</span>
	{:else if node.type === "element"}
		<svelte:element
			this={node.tagName}
			{...attributesOf(node)}
			class={[
				attributesOf(node).class,
				node.tagName === "a" &&
					!sentence &&
					"inline-flex min-h-6 min-w-6 items-center pointer-coarse:min-h-touch pointer-coarse:min-w-touch",
			]}
		>
			<HastNodes
				nodes={node.children}
				inSentence={sentence && INLINE.has(node.tagName)}
			/>
		</svelte:element>
	{:else}
		{(node as Text).value}
	{/if}
{/each}
