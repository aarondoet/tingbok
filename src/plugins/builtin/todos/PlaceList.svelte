<!--
	The protocols a todo appears in, oldest first: the appearance overview of the detail page and of the
	history popover. The server sends only what the reader may see.
-->
<script lang="ts">
	import { A, Badge } from "@tingbok/plugin-sdk/ui";
	import DraftChip from "./DraftChip.svelte";
	import { m } from "./i18n.gen.js";
	import { statusLabel } from "./labels.ts";
	import type { PlaceDto } from "./server.ts";

	const { places }: { places: readonly PlaceDto[] } = $props();

	const href = (place: PlaceDto) =>
		`/protocols/${place.slug}${place.agendaAnchor ? `#${place.agendaAnchor}` : ""}`;
	const names = (place: PlaceDto) =>
		(place.assignees ?? []).map((assignee) => assignee.name).join(", ");
</script>

<ol class="space-y-2 text-sm">
	{#each places as place, index (index)}
		<li class="border-s-2 border-border ps-2">
			<p class="flex flex-wrap items-center gap-1">
				<A standalone href={href(place)}>{place.title}</A>
				<span>{`${place.typeName} · ${place.date}`}</span>
			</p>
			<p class="flex flex-wrap items-center gap-1">
				<Badge>
					{place.kind === "occurrence"
						? m.place_occurrence()
						: m.place_reference()}
				</Badge>
				{#if place.draft}
					<DraftChip label={m.place_draft()} />
				{:else}
					<Badge color="success">{m.place_published()}</Badge>
				{/if}
				{#if place.internal}
					<Badge>{m.place_internal()}</Badge>
				{/if}
			</p>
			{#if place.agendaTitle}
				<p>{m.place_agenda({ title: place.agendaTitle })}</p>
			{/if}
			{#if place.status}
				<p>{m.place_status({ status: statusLabel(place.status) })}</p>
			{/if}
			{#if names(place)}
				<p>{m.assigned_to({ names: names(place) })}</p>
			{/if}
		</li>
	{/each}
</ol>
