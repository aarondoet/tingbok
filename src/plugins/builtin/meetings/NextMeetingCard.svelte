<!--
	The "Next meeting" card of a protocol's sidebar: the meetings planned from the protocol's meeting blocks that
	have not started yet. The planned protocol's address is shown to readers of its internal parts only.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { A } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";

	const { protocolId }: { protocolId: string } = $props();

	type Meeting = {
		meetingId: string;
		date: string;
		title?: string;
		location?: string;
		url?: string;
		protocolId?: string;
		slug?: string;
	};

	const actions = usePluginActions("builtin:meetings");
	let meetings = $state<Meeting[] | undefined>(undefined);
	let failed = $state(false);

	onMount(async () => {
		try {
			meetings = (await actions.nextMeetings({ protocolId })).meetings;
		} catch {
			failed = true;
		}
	});
	/** The title and the location, each after a separator; nothing when the meeting names neither. */
	const details = (meeting: Meeting) =>
		[meeting.title, meeting.location]
			.filter(Boolean)
			.map((part) => ` · ${part}`)
			.join("");
</script>

<section
	class="rounded border border-border p-3"
	aria-labelledby="next-meeting-title"
>
	<h2 id="next-meeting-title" class="text-sm font-semibold">
		{m.card_title()}
	</h2>
	<noscript><p class="text-sm">{m.noscript_list()}</p></noscript>
	{#if failed}
		<p role="status" class="text-sm">{m.card_failed()}</p>
	{:else if meetings === undefined}
		<p role="status" class="text-sm">{m.card_loading()}</p>
	{:else if meetings.length === 0}
		<p class="text-sm">{m.card_none()}</p>
	{:else}
		<ul class="space-y-2 text-sm">
			{#each meetings as meeting (meeting.meetingId)}
				<li>
					<span class="font-medium">{meeting.date}</span>
					<span>{details(meeting)}</span>
					{#if meeting.url}
						<A standalone href={meeting.url}>{m.join_online()}</A>
					{/if}
					{#if meeting.slug}
						<A standalone href={`/protocols/${meeting.slug}`}>
							{m.card_open()}
						</A>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>
