<!--
	The print button of a protocol's toolbar. It is shown only to a user who may print on at least one
	printer, so nothing about printing appears while no printer is configured for them. It opens the print
	dialog; the dialog is mounted only while it is open, so its state starts fresh each time.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Button } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import PrintDialog from "./PrintDialog.svelte";
	import { m } from "./i18n.gen.js";

	const {
		protocolId,
		hasInternal,
	}: { protocolId: string; hasInternal: boolean } = $props();

	const actions = usePluginActions("builtin:printer");

	let available = $state(false);
	let dialog = $state(false);

	onMount(async () => {
		try {
			available = (await actions.printers({})).length > 0;
		} catch {
			available = false;
		}
	});
</script>

{#if available}
	<Button color="secondary" onclick={() => (dialog = true)}>
		{m.print_button()}
	</Button>
{/if}

{#if dialog}
	<PrintDialog {protocolId} {hasInternal} onclose={() => (dialog = false)} />
{/if}
