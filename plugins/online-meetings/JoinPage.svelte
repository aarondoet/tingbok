<!--
	Where the link into a room leads people it cannot let in: the time the room opens, or why it did not work, and
	the link. The server answers it with the state of the room, so it works without JavaScript.
-->
<script lang="ts">
	import { A, Alert, Heading, P } from "@tingbok/plugin-sdk/ui";
	import type { RoomAnswer } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import RoomStatus from "./RoomStatus.svelte";

	const {
		data,
	}: { data: { params: Record<string, string>; output?: unknown } } = $props();

	// Follows the page when it is opened for another protocol; the status writes what it learns later.
	let answer = $derived(
		(data.output as RoomAnswer | undefined) ?? { state: "none" as const },
	);
</script>

<div class="space-y-4">
	<Heading level={1}>{m.heading()}</Heading>
	{#if data.params["failed"] !== undefined}
		<Alert kind="danger">{m.failed()}</Alert>
	{/if}
	{#if answer.state !== "none"}
		<P>{answer.room}</P>
	{/if}
	<!-- Only a page of a protocol has a room to ask about. -->
	<RoomStatus protocolId={data.params["protocol"]!} bind:answer />
	{#if answer.state === "early"}
		<P>{m.reload()}</P>
	{/if}
	{#if answer.state !== "none"}
		<A standalone href={`/protocols/${answer.slug}`}>{m.open_protocol()}</A>
	{/if}
</div>
