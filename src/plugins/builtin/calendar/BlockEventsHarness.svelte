<!--
	Test-only: the block view with its settings changed by a control, so a test can change them while a request is
	pending. It is not imported by the plugin's client.
-->
<script lang="ts">
	import BlockEvents from "./BlockEvents.svelte";

	let range = $state("P7D");
</script>

<button
	type="button"
	data-testid="wider"
	aria-label="Wider range"
	onclick={() => (range = "P30D")}
></button>
<BlockEvents
	lang="calendar"
	source=""
	attributes={{ range }}
	body=""
	protocolId="p-1"
/>
