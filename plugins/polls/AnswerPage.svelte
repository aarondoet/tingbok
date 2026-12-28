<!--
	What a link opens, without signing in. Somebody who came through the shared link gets a link of their own with the first
	answer, and the page goes on with that one.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { A, Alert, Heading, P } from "@tingbok/plugin-sdk/ui";
	import type { PollView } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { answerPage } from "./paths.ts";
	import Poll from "./Poll.svelte";

	const {
		data,
	}: { data: { params: Record<string, string>; output?: unknown } } = $props();

	const actions = usePluginActions("tingbok:polls");
	/** The link somebody got just now. */
	let joined = $state<string>();
	const token = $derived(joined ?? data.params["token"]!);
	let view = $derived((data.output as { poll?: PollView } | undefined)?.poll);

	async function reload(own?: string) {
		joined = own ?? joined;
		view = (await actions.linked({ token })).poll;
	}
</script>

{#if view === undefined}
	<div class="space-y-4">
		<Heading level={1}>{m.heading_one()}</Heading>
		<Alert kind="warning">{m.link_missing()}</Alert>
	</div>
{:else}
	<div class="space-y-4">
		<Poll {view} who={{ token }} {reload} />
		{#if joined !== undefined}
			<P><A standalone href={answerPage(joined)}>{m.answer_link()}</A></P>
		{/if}
	</div>
{/if}
