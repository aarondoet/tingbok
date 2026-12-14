<!--
	The toolbar of a protocol: the actions the plugins added to `protocol.toolbar` (printing, for one), in a
	labelled group above the text. The group appears only when a plugin contributes, so a protocol without
	plugin actions has no empty region. Needs JavaScript: the plugins' actions are client components.
-->
<script lang="ts">
	import { getContext } from "svelte";
	import { RUNTIME_CONTEXT } from "@tingbok/plugin-sdk/client";
	import Slot from "#lib/plugin-runtime/client/Slot.svelte";
	import type { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
	import { m } from "#lib/i18n/generated/messages.js";

	const {
		protocolId,
		hasInternal,
		canEdit,
	}: { protocolId: string; hasInternal: boolean; canEdit: boolean } = $props();

	const runtime = getContext<ClientRuntime | undefined>(RUNTIME_CONTEXT);
	const contributed = $derived(
		(runtime?.slots("protocol.toolbar").length ?? 0) > 0,
	);
</script>

{#if contributed}
	<div
		role="group"
		class="mb-4 flex flex-wrap items-center gap-2"
		aria-label={m.protocol_toolbar_label()}
	>
		<Slot
			name="protocol.toolbar"
			props={{ protocolId, hasInternal, canEdit }}
		/>
	</div>
{/if}
