<!--
	A version's text or the diff of two, as a preformatted block: every segment carries its author's
	style (a colour and an underline pattern, so authors are not told apart by colour alone) and a
	tooltip with the author and the time. Added text is an `ins`, removed text a `del`. The legend
	names each author once.
-->
<script lang="ts">
	import { m } from "#lib/i18n/generated/messages.js";
	import { Temporal } from "#lib/time/temporal.ts";
	import type { DiffSegment } from "./diff.ts";
	import { authorKeyOf, authorStyleOf } from "./author.ts";

	type Props = {
		segments: DiffSegment[];
		/** The people the segments name, by id. */
		users: { id: string; name: string }[];
	};
	const { segments, users }: Props = $props();

	/** The name an author is shown by. */
	function nameOf(author: DiffSegment["author"]): string {
		if (author.kind === "system") return m.history_author_system();
		if (author.kind === "unknown") return m.history_author_unknown();
		return (
			users.find((user) => user.id === author.userId)?.name ??
			m.history_author_deleted()
		);
	}

	function titleOf(segment: DiffSegment): string {
		const author = nameOf(segment.author);
		return segment.at === null
			? author
			: m.history_written_by({
					author,
					at: Temporal.Instant.from(segment.at),
				});
	}

	const legend = $derived.by(() => {
		const seen = new Map<string, { name: string; style: number }>();
		for (const { author } of segments) {
			const key = authorKeyOf(author);
			if (!seen.has(key)) {
				seen.set(key, { name: nameOf(author), style: authorStyleOf(key) });
			}
		}
		return [...seen.values()];
	});
</script>

{#if legend.length > 0}
	<ul class="flex flex-wrap gap-x-3 text-sm" aria-label={m.history_legend()}>
		{#each legend as entry (entry.name)}
			<li><span class="swatch author-{entry.style}">{entry.name}</span></li>
		{/each}
	</ul>
{/if}
<!-- svelte-ignore a11y_no_noninteractive_tabindex -- a scrollable region must be reachable by keyboard -->
<pre
	class="overflow-x-auto rounded-sm border border-border p-2 text-sm whitespace-pre-wrap"
	tabindex="0"
	role="region"
	aria-label={m.history_text_label()}>{#each segments as segment, index (index)}{#if segment.change === "added"}<ins
				class="author-{authorStyleOf(
					authorKeyOf(segment.author),
				)} bg-primary-100 text-primary-900"
				title={titleOf(segment)}>{segment.text}</ins
			>{:else if segment.change === "removed"}<del
				class="author-{authorStyleOf(
					authorKeyOf(segment.author),
				)} bg-danger-100 text-danger-900"
				title={titleOf(segment)}>{segment.text}</del
			>{:else}<span
				class="author-{authorStyleOf(authorKeyOf(segment.author))}"
				title={titleOf(segment)}>{segment.text}</span
			>{/if}{/each}</pre>

<style>
	.author-0,
	.swatch.author-0 {
		border-bottom: 2px solid var(--color-primary-600);
	}
	.author-1,
	.swatch.author-1 {
		border-bottom: 2px dashed var(--color-danger-600);
	}
	.author-2,
	.swatch.author-2 {
		border-bottom: 2px dotted var(--color-primary-800);
	}
	.author-3,
	.swatch.author-3 {
		border-bottom: 3px double var(--color-danger-800);
	}
	.author-4,
	.swatch.author-4 {
		border-bottom: 2px solid var(--color-primary-400);
	}
	.author-5,
	.swatch.author-5 {
		border-bottom: 2px dashed var(--color-muted);
	}
</style>
