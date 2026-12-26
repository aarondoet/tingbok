<!--
	The sidebar of a protocol: the components the plugins added to `protocol.sidebar`, in a labelled
	landmark beside the text on wide screens and below it on narrow ones. The landmark appears only when
	a plugin contributes, so a protocol without plugin panels has no empty region; it is hidden as well when
	no panel has something to show this reader. Needs JavaScript: the plugins' panels are client components.
-->
<script lang="ts">
	import { getContext } from "svelte";
	import type { ProtocolSidebarSlotProps } from "@tingbok/plugin-sdk";
	import { RUNTIME_CONTEXT } from "@tingbok/plugin-sdk/client";
	import Slot from "#lib/plugin-runtime/client/Slot.svelte";
	import type { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
	import { m } from "#lib/i18n/generated/messages.js";

	const props: ProtocolSidebarSlotProps = $props();

	const runtime = getContext<ClientRuntime | undefined>(RUNTIME_CONTEXT);
	const contributed = $derived(
		(runtime?.slots("protocol.sidebar").length ?? 0) > 0,
	);
</script>

{#if contributed}
	<aside
		class="flex min-w-0 flex-col gap-4 empty:hidden border-t border-current/20 pt-4 md:border-t-0 md:pt-0"
		aria-label={m.protocol_sidebar_label()}
	>
		<Slot name="protocol.sidebar" props={{ ...props }} />
	</aside>
{/if}
