<!--
	One agenda item beside the editor: where it begins in the transcript, what was said, and a suggested text. A
	suggestion enters the protocol only when somebody accepts it.
-->
<script lang="ts">
	import {
		Alert,
		Button,
		Details,
		Field,
		Heading,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { readable } from "./block.ts";
	import { m } from "./i18n.gen.js";
	import { errorText, sourceText } from "./labels.ts";
	import { clock } from "./transcript.ts";
	import Transcript from "./Transcript.svelte";
	import type { Source } from "./types.ts";

	type Passage = { id: string; recordingId: string; at: number; text: string };
	type Props = {
		item: {
			anchor: string;
			title: string;
			internal: boolean;
			start?: string;
			suggestion?: {
				id: string;
				source: Source;
				state: "writing" | "ready" | "failed";
				text: string;
				lastError?: string;
			};
		};
		/** What was said about the item. */
		own: Passage[];
		/** All passages, to choose where the item begins. */
		passages: Passage[];
		canSuggest: boolean;
		isBusy: boolean;
		onstart: (passage: string | null) => void;
		onsuggest: () => void;
		onaccept: (id: string) => void;
		ondiscard: (id: string) => void;
		onretry: (id: string) => void;
	};
	const {
		item,
		own,
		passages,
		canSuggest,
		isBusy,
		onstart,
		onsuggest,
		onaccept,
		ondiscard,
		onretry,
	}: Props = $props();

	const uid = $props.id();
	const suggestion = $derived(item.suggestion);
	const title = $derived(item.title || m.item_untitled());
	const begins = ({ at, text }: Passage) =>
		`${clock(at)} ${text.length > 60 ? `${text.slice(0, 60)}…` : text}`;
</script>

<section
	class="space-y-2 rounded border border-border p-2"
	aria-labelledby={`${uid}-title`}
	data-item={item.anchor}
>
	<Heading level={3} id={`${uid}-title`}>{title}</Heading>
	{#if item.internal}
		<P class="text-sm text-muted">{m.item_internal()}</P>
	{/if}
	{#if passages.length > 0}
		<Field label={m.item_begins()}>
			<Select
				value={item.start ?? ""}
				disabled={isBusy}
				aria-label={m.item_begins_of({ title })}
				onchange={(event) => onstart(event.currentTarget.value || null)}
			>
				<option value="">{m.item_not_heard()}</option>
				{#each passages as passage (passage.id)}
					<!-- Spread: Svelte would add a fallback for an empty value that never occurs. -->
					<option {...{ value: passage.id }}>{begins(passage)}</option>
				{/each}
			</Select>
		</Field>
	{/if}
	{#if own.length > 0}
		<Details>
			{#snippet summary()}{m.item_said()}{/snippet}
			<Transcript passages={own} />
		</Details>
	{/if}
	{#if suggestion === undefined}
		{#if canSuggest}
			<Button
				type="button"
				color="secondary"
				disabled={isBusy}
				aria-label={m.suggest_for({ title })}
				onclick={onsuggest}
			>
				{m.suggest()}
			</Button>
		{/if}
	{:else}
		<div class="space-y-1" aria-live="polite">
			{#if suggestion.state === "writing"}
				<P>{m.suggestion_writing()}</P>
			{:else if suggestion.state === "failed"}
				<Alert kind="danger">
					{m.suggestion_failed({ reason: errorText(suggestion.lastError!) })}
				</Alert>
			{:else}
				<P class="text-sm font-medium">
					{m.suggestion_ready({ source: sourceText(suggestion.source) })}
				</P>
			{/if}
			{#if suggestion.text !== ""}
				<p class="text-sm break-words whitespace-pre-wrap">
					{readable(suggestion.text)}
				</p>
			{/if}
		</div>
		<div class="flex flex-wrap gap-1">
			{#if suggestion.state === "ready"}
				<Button
					type="button"
					disabled={isBusy}
					aria-label={m.accept_for({ title })}
					onclick={() => onaccept(suggestion.id)}
				>
					{m.accept()}
				</Button>
			{:else if suggestion.state === "failed"}
				<Button
					type="button"
					color="secondary"
					disabled={isBusy}
					aria-label={m.retry_for({ title })}
					onclick={() => onretry(suggestion.id)}
				>
					{m.retry()}
				</Button>
			{/if}
			<Button
				type="button"
				color="secondary"
				disabled={isBusy}
				aria-label={m.discard_for({ title })}
				onclick={() => ondiscard(suggestion.id)}
			>
				{m.discard()}
			</Button>
		</div>
		{#if suggestion.state === "ready"}
			<P class="text-sm text-muted">{m.accept_hint()}</P>
		{/if}
	{/if}
</section>
