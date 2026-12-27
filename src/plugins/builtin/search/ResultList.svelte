<!-- One page of search results. Another plugin may replace each of them. -->
<script lang="ts">
	import { Replaceable } from "@tingbok/plugin-sdk/client";
	import { m } from "./i18n.gen.js";
	import ResultRow from "./ResultRow.svelte";
	import type { SearchResult } from "./types.ts";

	const { rows }: { rows: SearchResult[] } = $props();
</script>

<ol class="space-y-4" aria-label={m.results_label()}>
	{#each rows as result (result.id)}
		<li class="space-y-1 border-s-2 border-border ps-2">
			<Replaceable
				key="builtin:search/ResultRow"
				component={ResultRow}
				props={{ result }}
			/>
		</li>
	{/each}
</ol>
