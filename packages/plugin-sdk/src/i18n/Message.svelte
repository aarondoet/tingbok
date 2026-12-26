<!--
	Renders a message with markup: each tag is rendered by the snippet of the same name, which
	receives the tag's options and (for {#tag}…{/tag}) its children. Server-rendered, so it works
	without JavaScript. Message text is always text; HTML in a message is never interpreted.

	<Message message={m.cta} inputs={{ url: "/docs" }}>
		{#snippet link({ children, options })}<a href={options.href}>{@render children()}</a>{/snippet}
	</Message>
-->
<script
	lang="ts"
	generics="I extends Record<string, unknown>, M extends MarkupSchema"
>
	import type { Snippet } from "svelte";
	import type { MarkupSchema, Msg } from "./types.ts";
	import { type Node, toTree } from "./tree.ts";

	type TagSnippet<T extends MarkupSchema[string]> = T extends { children: true }
		? Snippet<[{ children: Snippet; options: T["options"] }]>
		: Snippet<[{ options: T["options"] }]>;

	type Props = {
		message: Msg<I, M>;
		/** Formats in this locale instead of the page's. */
		locale?: string;
		/** Shows instants in this zone instead of the page's. */
		timeZone?: string;
	} & (Record<never, never> extends I ? { inputs?: I } : { inputs: I }) & {
			[K in keyof M]: TagSnippet<M[K]>;
		};

	const { message, inputs, locale, timeZone, ...tags }: Props = $props();

	const snippets = $derived(
		tags as unknown as Record<
			string,
			| Snippet<[{ children?: Snippet; options: Record<string, unknown> }]>
			| undefined
		>,
	);

	const tree = $derived(
		toTree(
			(
				message.parts as (i?: I, o?: object) => ReturnType<typeof message.parts>
			)(inputs, { locale, timeZone }),
		),
	);
</script>

{#snippet nodes(list: Node[])}
	{#each list as node, index (index)}
		{#if typeof node === "string"}
			{node}
		{:else}
			{const tag = $derived(snippets[node.name])}
			{#snippet children()}
				{@render nodes(node.children ?? [])}
			{/snippet}
			{#if tag}
				{@render tag(
					node.children === null
						? { options: node.options }
						: { children, options: node.options },
				)}
			{:else}
				{@render children()}
			{/if}
		{/if}
	{/each}
{/snippet}

{@render nodes(tree)}
