<!-- The overview of the documentation (`/docs`): the search and every page by audience. -->
<script lang="ts">
	import { A, Heading, P } from "@tingbok/plugin-sdk/ui";
	import { docsGroupLabel } from "#lib/components/nav.ts";
	import DocsSearch from "#lib/docs/DocsSearch.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { PageProps } from "./$types";

	const { data }: PageProps = $props();
</script>

<div class="flex flex-col gap-3">
	<Heading level={1}>{m.docs_title()}</Heading>
	<P>{m.docs_intro()}</P>
	<DocsSearch locale={data.i18n.locale} />
	{#each data.docs as group (group.id)}
		<section aria-labelledby={`docs-${group.id}`} class="flex flex-col gap-1">
			<Heading level={2} id={`docs-${group.id}`}>
				{docsGroupLabel(group.id)}
			</Heading>
			<ul class="flex flex-col gap-1">
				{#each group.pages as entry (entry.href)}
					<li>
						<A
							href={entry.href}
							class="inline-flex min-h-6 items-center pointer-coarse:min-h-touch"
						>
							{entry.title}
						</A>
					</li>
				{/each}
			</ul>
		</section>
	{/each}
</div>
