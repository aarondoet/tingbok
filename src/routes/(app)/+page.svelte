<!--
	The dashboard: the upcoming and the recent protocols the user may read, then the slot plugins fill
	with widgets. The lists are plain links, so they work without JavaScript.
-->
<script lang="ts">
	import { A, Badge, Heading, P } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import Slot from "#lib/plugin-runtime/client/Slot.svelte";
	import { statusLabel } from "#lib/protocols/status.ts";
	import { resolve } from "$app/paths";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	const lists = $derived([
		{
			id: "dashboard-upcoming",
			title: m.dashboard_upcoming(),
			none: m.dashboard_upcoming_none(),
			rows: data.upcoming,
		},
		{
			id: "dashboard-recent",
			title: m.dashboard_recent(),
			none: m.dashboard_recent_none(),
			rows: data.recent,
		},
	]);
</script>

<div class="flex flex-col gap-2">
	<Heading level={1}>{m.home_title()}</Heading>
	<div class="grid gap-2 md:grid-cols-2">
		{#each lists as list (list.id)}
			<section aria-labelledby={list.id} class="flex flex-col gap-1">
				<Heading level={2} id={list.id}>{list.title}</Heading>
				{#if list.rows.length === 0}
					<P>{list.none}</P>
				{:else}
					<ul class="flex flex-col gap-1">
						{#each list.rows as row (row.id)}
							<li class="flex flex-wrap items-baseline gap-1">
								<span>{row.date}</span>
								<A
									standalone
									href={resolve("/(app)/protocols/[slug]", { slug: row.slug })}
								>
									{row.slug}
								</A>
								<span>{row.typeName}</span>
								<Badge>{statusLabel(row.status)}</Badge>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		{/each}
	</div>
	{#if data.upcoming.length > 0 || data.recent.length > 0}
		<A standalone href={resolve("/(app)/protocols")}>
			{m.dashboard_all_link()}
		</A>
	{/if}
	<Slot name="dashboard.widget" />
</div>
