<!--
	Links beside the app's PDF: to the signed copy once everybody has signed, and to the page about the signatures. Which
	protocols have signatures is asked after the page has loaded; without JavaScript the link to that page is always there.
-->
<script lang="ts">
	import type { SlotProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { A } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import type { ProtocolView } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { detailsPage, signedPath } from "./paths.ts";

	const { protocolId, slug, status }: SlotProps["protocol.downloads"] =
		$props();

	const actions = usePluginActions("tingbok:signatures");
	let view = $state.raw<ProtocolView>();
	const isPublished = $derived(status === "published");

	onMount(async () => {
		if (!isPublished) return;
		// Without an answer there is no link; the badges still say who signed.
		({ view } = await actions.panel({ protocolId }).catch(() => ({
			view: undefined,
		})));
	});
</script>

{#if isPublished}
	<noscript>
		<A standalone href={detailsPage(slug)}>{m.details_link()}</A>
	</noscript>
{/if}
{#if view !== undefined}
	{#if view.state === "signed"}
		<A standalone href={signedPath(slug, "public")}>{m.download_signed()}</A>
		{#if view.internalHash !== undefined}
			<A standalone href={signedPath(slug, "internal")}>
				{m.download_signed_internal()}
			</A>
		{/if}
	{/if}
	<A standalone href={detailsPage(slug)}>{m.details_link()}</A>
{/if}
