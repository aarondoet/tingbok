<!--
	A plugin's block where a protocol is read, when no view can show it: its type, its fields and its text, never
	the source with its fences. A plugin that is not enabled, has no view or could not load its data ends here.
-->
<script lang="ts">
	import { m } from "#lib/i18n/generated/messages.js";
	import { fieldTextOf } from "./field-text.ts";

	type Props = {
		lang: string;
		attributes: Readonly<Record<string, unknown>>;
		body: string;
	};

	let { lang, attributes, body }: Props = $props();

	const fields = $derived(
		Object.entries(attributes)
			.map(([name, value]) => ({ name, text: fieldTextOf(value) }))
			.filter(({ text }) => text !== ""),
	);
</script>

<div
	role="group"
	class="my-2 rounded border border-border p-2 text-sm"
	aria-label={m.preview_block({ lang })}
>
	<p class="font-medium">{m.preview_block({ lang })}</p>
	{#if fields.length > 0}
		<dl class="grid grid-cols-[auto_1fr] gap-x-3">
			{#each fields as { name, text } (name)}
				<dt>{name}</dt>
				<dd class="wrap-anywhere">{text}</dd>
			{/each}
		</dl>
	{/if}
	{#if body.trim() !== ""}
		<p class="mt-1 wrap-anywhere whitespace-pre-wrap">{body.trim()}</p>
	{/if}
</div>
