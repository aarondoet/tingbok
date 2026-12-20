<!-- The results of a documentation search (`/docs/search?q=…`). -->
<script lang="ts">
	import { Heading, P } from "@tingbok/plugin-sdk/ui";
	import DocsHits from "#lib/docs/DocsHits.svelte";
	import DocsSearch from "#lib/docs/DocsSearch.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { PageProps } from "./$types";

	const { data }: PageProps = $props();
</script>

<div class="flex flex-col gap-3">
	<Heading level={1}>{m.docs_search_title()}</Heading>
	{#key data.query}
		<DocsSearch locale={data.i18n.locale} query={data.query} />
	{/key}
	{#if data.query.trim() !== ""}
		<P>{m.docs_search_count({ count: data.hits.length })}</P>
		<DocsHits hits={data.hits} />
	{/if}
</div>
