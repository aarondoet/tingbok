<!--
	One page of search results: the kind (icon and text), the title (a link when the reader may follow it),
	the snippet with its matches marked, the date and the badges (icon and text, never colour alone).
-->
<script lang="ts">
	import { messageByKey } from "@tingbok/plugin-sdk/i18n";
	import { A, Badge, Heading } from "@tingbok/plugin-sdk/ui";
	import type { ResultRowDto } from "./actions.ts";
	import { m } from "./i18n.gen.js";

	const { rows }: { rows: ResultRowDto[] } = $props();

	/** A stored label is a message key; it reads as text where its message is loaded. */
	const textOf = (key: string): string => {
		const found = messageByKey(key);
		return found === undefined ? key : (found as unknown as () => string)();
	};
</script>

<ol class="space-y-4" aria-label={m.results_label()}>
	{#each rows as row (row.id)}
		<li class="space-y-1 border-s-2 border-border ps-2">
			<p class="flex flex-wrap items-center gap-2 text-sm">
				<span aria-hidden="true">{row.kindIcon}</span>
				<span>{textOf(row.kindLabel)}</span>
				{#if row.date}<time datetime={row.date}>{row.date}</time>{/if}
				{#each row.badges as badge (badge.label)}
					<Badge>
						<span aria-hidden="true">{badge.icon}</span>
						{textOf(badge.label)}
					</Badge>
				{/each}
			</p>
			<Heading level={2}>
				{#if row.url}
					<A standalone href={row.url}>{row.title}</A>
				{:else}
					{row.title}
				{/if}
			</Heading>
			<p class="text-sm">
				{#each row.snippet as piece, index (index)}
					{#if piece.match}<mark>{piece.text}</mark>{:else}{piece.text}{/if}
				{/each}
			</p>
		</li>
	{/each}
</ol>
