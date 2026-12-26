<!--
	What plugins add to one agenda item (the `agenda.item.actions` slot), as a labelled group below its
	heading. Without a plugin that adds something it renders nothing, and it is hidden when the plugins have
	nothing to show for this item.
-->
<script lang="ts">
	import { getContext } from "svelte";
	import type { AgendaItemSlotProps } from "@tingbok/plugin-sdk";
	import { RUNTIME_CONTEXT } from "@tingbok/plugin-sdk/client";
	import Slot from "#lib/plugin-runtime/client/Slot.svelte";
	import type { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
	import { m } from "#lib/i18n/generated/messages.js";

	const { protocolId, anchor, title, canEdit }: AgendaItemSlotProps = $props();

	const runtime = getContext<ClientRuntime | undefined>(RUNTIME_CONTEXT);
	const contributed = $derived(
		(runtime?.slots("agenda.item.actions").length ?? 0) > 0,
	);
</script>

{#if contributed}
	<div
		role="group"
		class="flex flex-wrap items-center gap-2 empty:hidden"
		aria-label={m.agenda_item_actions_label({ title })}
	>
		<Slot
			name="agenda.item.actions"
			props={{ protocolId, anchor, title, canEdit }}
		/>
	</div>
{/if}
