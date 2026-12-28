<!-- A resolution, for whoever is signed in. The server loads it, so it can be read without JavaScript. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { A, Alert, Heading, P } from "@tingbok/plugin-sdk/ui";
	import type { ResolutionView } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { LIST_PAGE } from "./paths.ts";
	import Resolution from "./Resolution.svelte";

	const {
		data,
	}: { data: { params: Record<string, string>; output?: unknown } } = $props();

	const actions = usePluginActions("tingbok:circulation");
	// Follows the page when it is opened for another resolution; an action writes what it changed.
	let view = $derived(
		(data.output as { resolution?: ResolutionView } | undefined)?.resolution,
	);

	async function reload() {
		view = (await actions.resolution({ id: data.params["id"]! })).resolution;
	}
</script>

<div class="space-y-4">
	{#if view === undefined}
		<Heading level={1}>{m.heading_one()}</Heading>
		<Alert kind="info">{m.missing()}</Alert>
	{:else}
		{#key view.id}
			<Resolution {view} who={{ id: view.id }} {reload} />
		{/key}
	{/if}
	<P><A standalone href={LIST_PAGE}>{m.back()}</A></P>
</div>
