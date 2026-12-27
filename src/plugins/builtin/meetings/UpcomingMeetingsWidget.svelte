<!--
	The dashboard's "Next meetings": the planned meetings of the meeting types the signed-in reader may read,
	soonest first. A planned protocol is linked to readers of its internal parts only.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { type ComponentProps, onMount } from "svelte";
	import { m } from "./i18n.gen.js";
	import MeetingEntries from "./MeetingEntries.svelte";

	const actions = usePluginActions("builtin:meetings");
	let meetings = $state<
		ComponentProps<typeof MeetingEntries>["meetings"] | undefined
	>(undefined);
	let failed = $state(false);

	onMount(async () => {
		try {
			meetings = (await actions.upcomingMeetings({})).meetings;
		} catch {
			failed = true;
		}
	});
</script>

<section
	class="rounded border border-border p-3"
	aria-labelledby="upcoming-meetings-title"
>
	<h2 id="upcoming-meetings-title" class="text-sm font-semibold">
		{m.widget_title()}
	</h2>
	<noscript><p class="text-sm">{m.noscript_list()}</p></noscript>
	{#if failed}
		<p role="status" class="text-sm">{m.card_failed()}</p>
	{:else if meetings === undefined}
		<p role="status" class="text-sm">{m.card_loading()}</p>
	{:else if meetings.length === 0}
		<p class="text-sm">{m.widget_none()}</p>
	{:else}
		<MeetingEntries {meetings} />
	{/if}
</section>
