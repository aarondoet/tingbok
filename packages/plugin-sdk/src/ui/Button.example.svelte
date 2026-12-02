<!-- Gallery: the three colours, and a disabled button. -->
<script lang="ts">
	import Button from "./Button.svelte";
</script>

<div class="flex flex-wrap gap-1">
	<Button type="button">Save</Button>
	<Button type="button" color="secondary">Cancel</Button>
	<Button type="button" color="danger">Delete protocol</Button>
	<Button type="button" disabled>Publishing…</Button>
</div>
