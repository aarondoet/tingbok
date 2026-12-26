<!--
	The badges the plugins give a protocol (ADR 0070), under its title on the protocol page and on the public
	page, rendered on the server. The text carries the meaning; the colour only supports it. A badge that refers
	to a protocol the reader may read links it.
-->
<script lang="ts">
	import { A, Badge } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";

	type Props = {
		badges: readonly {
			label: string;
			tone: "neutral" | "success" | "warning";
			link?: { href: string; text: string };
		}[];
	};
	const { badges }: Props = $props();
</script>

{#if badges.length > 0}
	<ul
		class="flex flex-wrap items-center gap-2"
		aria-label={m.protocol_badges_label()}
	>
		{#each badges as badge, index (index)}
			<li class="flex items-center gap-1 text-sm">
				<Badge color={badge.tone}>{badge.label}</Badge>
				{#if badge.link}
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a path core built for this reader -->
					<A standalone href={badge.link.href}>{badge.link.text}</A>
				{/if}
			</li>
		{/each}
	</ul>
{/if}
