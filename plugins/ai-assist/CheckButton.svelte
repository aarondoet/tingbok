<!-- Below a text written by AI: "Checked" turns it into normal text of the protocol. -->
<script lang="ts">
	import type { SlotProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Button, P } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";

	const { protocolId, attributes }: SlotProps["block.actions:ai-text"] =
		$props();

	const actions = usePluginActions("tingbok:ai-assist");
	const ref = $derived(
		typeof attributes["ref"] === "string" ? attributes["ref"] : undefined,
	);
	let hasFailed = $state(false);
	let isBusy = $state(false);

	async function check(id: string) {
		isBusy = true;
		hasFailed = false;
		try {
			// The preview then draws the text again, without this block.
			hasFailed = !(await actions.check({ protocolId, ref: id })).checked;
		} catch {
			hasFailed = true;
		} finally {
			isBusy = false;
		}
	}
</script>

<div class="mt-1 space-y-1">
	{#if ref === undefined}
		<P class="text-sm text-muted">{m.check_by_hand()}</P>
	{:else}
		<Button
			type="button"
			color="secondary"
			disabled={isBusy}
			onclick={() => check(ref)}
		>
			{m.check()}
		</Button>
		<P class="text-sm text-muted">{m.check_hint()}</P>
	{/if}
	{#if hasFailed}
		<Alert kind="danger"><p role="alert">{m.check_failed()}</p></Alert>
	{/if}
</div>
