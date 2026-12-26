<!--
	The head of a protocol's page: the title with its status, and the plugins' badges. Plugins may replace it
	(`ProtocolHeader` of `ctx.ui.override`), so the page's buttons and links are not part of it. Works without
	JavaScript.
-->
<script lang="ts">
	import type { ProtocolHeaderProps } from "@tingbok/plugin-sdk";
	import { Badge, Heading } from "@tingbok/plugin-sdk/ui";
	import HelpLink from "#lib/docs/HelpLink.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import ProtocolBadges from "./ProtocolBadges.svelte";

	const { title, statusLabel, hasInternal, badges }: ProtocolHeaderProps =
		$props();
</script>

<div class="flex flex-wrap items-baseline gap-2">
	<Heading level={1}>{title}</Heading>
	<Badge>{statusLabel}</Badge>
	{#if hasInternal}
		<Badge color="warning">{m.protocols_internal_chip()}</Badge>
	{/if}
	<HelpLink topic="editors" subject={m.docs_subject_protocols()} />
</div>
<ProtocolBadges {badges} />
