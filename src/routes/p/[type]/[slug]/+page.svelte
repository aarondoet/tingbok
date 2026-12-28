<!--
	The public page of a published protocol: its title, the link to the stored PDF and the public text,
	the downloads of plugins, all server-rendered. It loads no editor and needs no JavaScript.
-->
<script lang="ts">
	import { Slot } from "@tingbok/plugin-sdk/client";
	import { A, Heading, P } from "@tingbok/plugin-sdk/ui";
	import { setContext } from "svelte";
	import { ATTACHMENT_BASE, attachmentPath } from "#lib/attachments.ts";
	import { m } from "#lib/i18n/generated/messages.js";
	import OutlineView from "#lib/protocols/OutlineView.svelte";
	import ProtocolBadges from "#lib/protocols/ProtocolBadges.svelte";
	import { publicPath } from "#lib/protocols/public-path.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	// Images in the text load through the protocol's attachment route.
	setContext(ATTACHMENT_BASE, attachmentPath(data.slug, "").slice(0, -1));

	const title = $derived(
		data.frontTitle ??
			m.protocol_view_title({ type: data.typeName, date: data.date }),
	);
</script>

<div class="flex flex-col gap-2">
	<Heading level={1}>{title}</Heading>
	<ProtocolBadges badges={data.badges} />
	<P class="flex flex-wrap items-center gap-2">
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a download link to the export route -->
		<A standalone href={`${publicPath(data.type, data.slug)}/export.pdf`}>
			{m.protocol_view_pdf_link()}
		</A>
		<Slot
			name="protocol.downloads"
			props={{
				protocolId: data.id,
				typeId: data.typeId,
				slug: data.slug,
				status: "published",
				canReadInternal: false,
			}}
		/>
	</P>
	{#if data.outline.length === 0}
		<P>{m.protocol_view_empty()}</P>
	{:else}
		<OutlineView items={data.outline} protocolId={data.id} version="public" />
	{/if}
</div>
