<!--
	The "Next meeting" card of a protocol's sidebar: the meetings planned from the protocol's meeting blocks that
	have not started yet. The planned protocol's address is shown to readers of its internal parts only.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { type ComponentProps, onMount } from "svelte";
	import { m } from "./i18n.gen.js";
	import MeetingEntries from "./MeetingEntries.svelte";

	const { protocolId }: { protocolId: string } = $props();

	const actions = usePluginActions("builtin:meetings");
	let meetings = $state<
		ComponentProps<typeof MeetingEntries>["meetings"] | undefined
	>(undefined);
	let failed = $state(false);

	onMount(async () => {
		try {
			meetings = (await actions.nextMeetings({ protocolId })).meetings;
		} catch {
			failed = true;
		}
	});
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
		<MeetingEntries {meetings} />
	{/if}
</section>
