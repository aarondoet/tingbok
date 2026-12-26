<!-- "Vote on this motion" under a motion with a number: the page of the protocol's votes, with the motion chosen. -->
<script lang="ts">
	import { A } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import { votesPage } from "./paths.ts";

	const {
		protocolId,
		attributes,
	}: {
		protocolId: string;
		attributes: Readonly<Record<string, unknown>>;
	} = $props();

	const id = $derived(attributes["id"]);
</script>

{#if typeof id === "string"}
	<A standalone href={votesPage(protocolId, id)}>{m.vote_on({ id })}</A>
{/if}
