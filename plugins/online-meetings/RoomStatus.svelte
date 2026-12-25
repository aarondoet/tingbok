<!--
	Whether the room of a meeting can be joined, and the link into it. While the room is not open yet it asks again
	at the time the room opens, so the link appears by itself.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import { A, P } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import type { RoomAnswer } from "./actions.ts";

	let {
		protocolId,
		answer = $bindable(),
	}: { protocolId: string; answer: RoomAnswer } = $props();

	const actions = usePluginActions("tingbok:online-meetings");

	/** A browser cannot wait longer than about 24 days in one go; this asks again long before. */
	const LONGEST_WAIT_SECONDS = 3600;
	/** The clocks of the browser and the server may differ a little, so it does not ask in a tight loop. */
	const SHORTEST_WAIT_SECONDS = 5;
	const WAIT_AFTER_FAILURE_SECONDS = 60;

	$effect(() => {
		if (answer.state !== "early") return;
		const wait = Math.min(
			Math.max(answer.opensInSeconds, SHORTEST_WAIT_SECONDS),
			LONGEST_WAIT_SECONDS,
		);
		const timer = setTimeout(async () => {
			// Without an answer the old one is kept, as a new object: the wait starts again.
			answer = await actions.status({ protocol: protocolId }).catch(() => ({
				...answer,
				opensInSeconds: WAIT_AFTER_FAILURE_SECONDS,
			}));
		}, wait * 1000);
		return () => clearTimeout(timer);
	});
</script>

<div aria-live="polite">
	{#if answer.state === "open"}
		<A standalone href={answer.joinUrl} target="_blank" rel="noopener">
			{m.join()}
		</A>
	{:else if answer.state === "early"}
		<P>{m.early({ opens: Temporal.PlainDateTime.from(answer.opensAt) })}</P>
	{:else if answer.state === "ended"}
		<P>{m.ended()}</P>
	{:else}
		<P>{m.none()}</P>
	{/if}
</div>
