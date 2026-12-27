<!--
	The meetings of the "Next meeting" card and of the dashboard's list: date, title and location, the online meeting
	and the planned protocol for those who may open them, and what other plugins add (the slot `meeting.card`).
-->
<script lang="ts">
	import { Slot } from "@tingbok/plugin-sdk/client";
	import { A } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";

	type Meeting = {
		meetingId: string;
		date: string;
		title?: string;
		location?: string;
		url?: string;
		protocolId?: string;
		slug?: string;
	};
	const { meetings }: { meetings: Meeting[] } = $props();

	/** The title and the location, each after a separator; nothing when the meeting names neither. */
	const details = (meeting: Meeting) =>
		[meeting.title, meeting.location]
			.filter(Boolean)
			.map((part) => ` · ${part}`)
			.join("");
</script>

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
			<Slot
				name="builtin:meetings/meeting.card"
				props={{
					meetingId: meeting.meetingId,
					date: meeting.date,
					protocolId: meeting.protocolId,
				}}
			/>
		</li>
	{/each}
</ul>
