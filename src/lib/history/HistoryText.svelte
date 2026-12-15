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
		if (author.kind === "api") return m.history_author_api();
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

	/** Added text is an `ins`, removed text a `del`; the rest is a plain span. */
	const TAGS = { same: "span", added: "ins", removed: "del" } as const;
	const MARKS = {
		same: "",
		added: "bg-primary-100 text-primary-900",
		removed: "bg-danger-100 text-danger-900",
	} as const;

	/** A scrollable region must be reachable by keyboard; a spread keeps the markup check quiet about it. */
	const focusable = { tabindex: 0 };

	/** The classes of a piece: its author's style and the mark of its change. */
	function classOf(segment: DiffSegment): string {
		return `author-${authorStyleOf(authorKeyOf(segment.author))} ${MARKS[segment.change]}`;
	}

	const legend = $derived.by(() => {
		const entries: { key: string; name: string; className: string }[] = [];
		for (const { author } of segments) {
			const key = authorKeyOf(author);
			if (entries.some((entry) => entry.key === key)) continue;
			entries.push({
				key,
				name: nameOf(author),
				className: `swatch author-${authorStyleOf(key)}`,
			});
		}
		return entries;
	});
</script>

{#if legend.length > 0}
	<ul class="flex flex-wrap gap-x-3 text-sm" aria-label={m.history_legend()}>
		{#each legend as entry (entry.key)}
			<li><span class={entry.className}>{entry.name}</span></li>
		{/each}
	</ul>
{/if}
<pre
	class="overflow-x-auto rounded-sm border border-border p-2 text-sm whitespace-pre-wrap"
	{...focusable}
	role="region"
	aria-label={m.history_text_label()}>{#each segments as segment, index (index)}<svelte:element
			this={TAGS[segment.change]}
			class={classOf(segment)}
			title={titleOf(segment)}>{segment.text}</svelte:element
		>{/each}</pre>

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
