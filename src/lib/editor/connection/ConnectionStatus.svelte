<!--
	The connection of a protocol's room, in words (P5-10): what the connection does and what it means
	for the text. The visible text follows every change; the live region speaks only when the
	connection changes, so a screen reader is not told about every keystroke. A button retries at once
	while a retry waits. Leaving the page asks for confirmation while changes are not saved, and a
	browser that comes back online retries at once.
-->
<script lang="ts">
	import { Button } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { RoomState } from "./room.ts";
	import { spokenKey, statusKey, statusText } from "./status.ts";

	type Props = {
		/** The room's state (`RoomConnection.state`). */
		state: RoomState;
		/** Retries the connection now. */
		onReconnect: () => void;
	};

	let { state, onReconnect }: Props = $props();

	const key = $derived(statusKey(state));
	/** Changes only when the connection changes, so the live region is not re-read on each keystroke. */
	const spoken = $derived(statusText(spokenKey(key)));
</script>

<svelte:window
	onbeforeunload={(event) => {
		if (state.unsaved) {
			event.preventDefault();
			event.returnValue = "";
		}
	}}
	ononline={() => onReconnect()}
/>

<div class="connection-status">
	<p class="connection-status-text">{statusText(key)}</p>
	{#if state.status === "reconnecting"}
		<Button type="button" color="secondary" onclick={onReconnect}>
			{m.connection_reconnect()}
		</Button>
	{/if}
</div>
<p class="sr-only" role="status" aria-live="polite">{spoken}</p>

<style>
	.connection-status {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.5rem;
		font-size: 0.875rem;
	}

	.connection-status-text {
		margin: 0;
	}
</style>
