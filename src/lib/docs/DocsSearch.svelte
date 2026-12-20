<!--
	The search field of the documentation. The index is loaded when the field is first used, and the results
	appear below it while the reader types. Without JavaScript, or on Enter, the form opens the results page.
-->
<script lang="ts">
	import { Button, Input } from "@tingbok/plugin-sdk/ui";
	import { resolve } from "$app/paths";
	import { m } from "#lib/i18n/generated/messages.js";
	import DocsHits from "./DocsHits.svelte";
	import { type DocsSearchEntry, searchDocs } from "./search.ts";

	type Props = {
		/** The reader's language, which the index is in. */
		locale: string;
		/** The query of the results page; its results are on the page already. */
		query?: string;
	};
	const { locale, query = "" }: Props = $props();

	const id = $props.id();
	// The field starts with the page's query and then belongs to the reader.
	// svelte-ignore state_referenced_locally
	let text = $state(query);
	let index = $state.raw<readonly DocsSearchEntry[]>();
	let loading = false;

	/** The results shown below the field at once. */
	const SHOWN = 8;
	const typed = $derived(text.trim() !== "" && text !== query);
	const hits = $derived(index && typed ? searchDocs(index, text, SHOWN) : []);

	async function load() {
		if (loading) return;
		loading = true;
		try {
			const response = await fetch(
				`${resolve("/(app)/docs/index.json")}?${new URLSearchParams({ locale })}`,
			);
			if (!response.ok) throw new Error(response.statusText);
			index = (await response.json()) as DocsSearchEntry[];
		} catch {
			// The form still works; the next focus tries again.
			loading = false;
		}
	}
</script>

<search class="flex flex-col gap-2">
	<form
		action={resolve("/(app)/docs/search")}
		class="flex max-w-xl flex-wrap items-center gap-2"
	>
		<label for="{id}-q" class="text-sm font-medium">
			{m.docs_search_label()}
		</label>
		<Input
			id="{id}-q"
			name="q"
			type="search"
			maxlength={200}
			autocomplete="off"
			bind:value={text}
			onfocus={load}
			class="w-auto min-w-0 flex-1"
		/>
		<Button color="secondary">{m.docs_search_submit()}</Button>
	</form>
	<p role="status" class="text-sm text-muted empty:hidden">
		{#if index && typed}{m.docs_search_count({ count: hits.length })}{/if}
	</p>
	{#if hits.length > 0}<DocsHits {hits} />{/if}
</search>
