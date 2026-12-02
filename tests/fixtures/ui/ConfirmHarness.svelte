<!-- Test harness: the ConfirmDialog example with the outlet the root layout provides. -->
<script lang="ts">
	import ConfirmDialogExample from "../../../packages/plugin-sdk/src/ui/ConfirmDialog.example.svelte";
	import Confirmations from "../../../packages/plugin-sdk/src/ui/Confirmations.svelte";

	const { shown = true }: { shown?: boolean } = $props();
</script>

{#if shown}<ConfirmDialogExample />{/if}
<Confirmations />
