<!-- Gallery: a closed and an open disclosure. -->
<script lang="ts">
	import Details from "./Details.svelte";
</script>

<Details>
	{#snippet summary()}Attendance{/snippet}
	Eleven members, two guests.
</Details>
<Details open>
	{#snippet summary()}Decisions{/snippet}
	The budget was approved.
</Details>
