<!-- What a personal link opens: the resolution and the vote, without signing in. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Heading } from "@tingbok/plugin-sdk/ui";
	import type { ResolutionView } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import Resolution from "./Resolution.svelte";

	const {
		data,
	}: { data: { params: Record<string, string>; output?: unknown } } = $props();

	const actions = usePluginActions("tingbok:circulation");
	const token = $derived(data.params["token"]!);
	let view = $derived(
		(data.output as { resolution?: ResolutionView } | undefined)?.resolution,
	);

	async function reload() {
		view = (await actions.linked({ token })).resolution;
	}
</script>

{#if view === undefined}
	<div class="space-y-4">
		<Heading level={1}>{m.heading_one()}</Heading>
		<Alert kind="warning">{m.link_missing()}</Alert>
	</div>
{:else}
	<Resolution {view} who={{ token }} {reload} />
{/if}
