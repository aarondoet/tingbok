<!-- Gallery: three tabs. -->
<script lang="ts">
	import Tabs from "./Tabs.svelte";

	const tabs = [
		{ id: "text", label: "Text" },
		{ id: "history", label: "History" },
		{ id: "files", label: "Attachments" },
	];
	let selected = $state("text");
</script>

<Tabs label="Protocol" {tabs} bind:selected>
	{#snippet panel(tab)}<p>{`Content of ${tab.label}`}</p>{/snippet}
</Tabs>
