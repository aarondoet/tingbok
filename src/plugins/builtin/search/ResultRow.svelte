<!--
	One result: the kind (icon and text), the title (a link when the reader may follow it), the snippet with its
	matches marked, the date and the badges (icon and text, never colour alone). Another plugin may replace it.
-->
<script lang="ts">
	import { A, Badge, Heading, Icon } from "@tingbok/plugin-sdk/ui";
	import { textOf } from "./text.ts";
	import type { SearchResult } from "./types.ts";

	const { result }: { result: SearchResult } = $props();
</script>

<p class="flex flex-wrap items-center gap-2 text-sm">
	<Icon name={result.kindIcon} />
	<span>{textOf(result.kindLabel)}</span>
	{#if result.date}<time datetime={result.date}>{result.date}</time>{/if}
	{#each result.badges as badge (badge.label)}
		<Badge>
			<Icon name={badge.icon} class="size-3" />
			<span>{textOf(badge.label)}</span>
		</Badge>
	{/each}
</p>
<Heading level={2}>
	{#if result.url}
		<A standalone href={result.url}>{result.title}</A>
	{:else}
		{result.title}
	{/if}
</Heading>
<p class="text-sm">
	{#each result.snippet as piece, index (index)}
		{#if piece.match}<mark>{piece.text}</mark>{:else}{piece.text}{/if}
	{/each}
</p>
