<!-- The votes of one protocol: people vote here, and whoever edits the protocol runs the votes. Needs JavaScript. -->
<script lang="ts">
	import { Heading, NoScriptNotice } from "@tingbok/plugin-sdk/ui";
	import type { Overview } from "./actions.ts";
	import Ballots from "./Ballots.svelte";
	import { m } from "./i18n.gen.js";

	const {
		data,
	}: { data: { params: Record<string, string>; output?: unknown } } = $props();

	const initial = $derived(data.output as Overview | undefined);
	const protocolId = $derived(data.params["protocol"] ?? "");
</script>

<div class="space-y-4">
	<Heading level={1}>{m.heading()}</Heading>
	<NoScriptNotice />
	{#key protocolId}
		<Ballots {protocolId} {initial} motionId={data.params["motion"]} />
	{/key}
</div>
