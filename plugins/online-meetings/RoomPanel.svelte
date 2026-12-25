<!--
	The online meeting in the sidebar of a protocol. It takes no space for a protocol without one, and none once the
	meeting is over.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { A, Alert } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import type { RoomAnswer } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { joinPage } from "./paths.ts";
	import RoomStatus from "./RoomStatus.svelte";

	const { protocolId }: { protocolId: string } = $props();

	const actions = usePluginActions("tingbok:online-meetings");
	let answer = $state.raw<RoomAnswer | undefined>();
	let failed = $state(false);

	onMount(async () => {
		try {
			answer = await actions.status({ protocol: protocolId });
		} catch {
			failed = true;
		}
	});
</script>

<noscript>
	<A standalone href={joinPage(protocolId)}>{m.noscript()}</A>
</noscript>
{#if failed}
	<Alert kind="danger">{m.load_failed()}</Alert>
{:else if answer?.state === "early" || answer?.state === "open"}
	<section
		class="rounded border border-border p-3 text-sm"
		aria-labelledby="online-meeting-title"
	>
		<h2 id="online-meeting-title" class="font-semibold">{m.heading()}</h2>
		<RoomStatus {protocolId} bind:answer />
	</section>
{/if}
