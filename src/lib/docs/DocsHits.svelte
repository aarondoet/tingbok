<!-- The sections a documentation search found: a link to each with an excerpt. -->
<script lang="ts">
	import { A } from "@tingbok/plugin-sdk/ui";
	import type { DocsSearchHit } from "./search.ts";

	const { hits }: { hits: readonly DocsSearchHit[] } = $props();
</script>

<ul class="flex flex-col gap-2">
	{#each hits as hit (hit.href)}
		<li>
			<A
				href={hit.href}
				class="inline-flex min-h-6 items-center pointer-coarse:min-h-touch"
			>
				{hit.heading === undefined ? hit.page : `${hit.page}: ${hit.heading}`}
			</A>
			<p class="text-sm break-words text-muted">{hit.excerpt}</p>
		</li>
	{/each}
</ul>
