<!-- Gallery: a card with a title, actions and a footer, and a plain card. -->
<script lang="ts">
	import Button from "./Button.svelte";
	import Card from "./Card.svelte";
</script>

<div class="grid gap-2 sm:grid-cols-2">
	<Card title="Board meeting">
		{#snippet actions()}<Button color="secondary">Edit</Button>{/snippet}
		Every second Tuesday, 18:00.
		{#snippet footer()}<span class="text-muted">12 protocols</span>{/snippet}
	</Card>
	<Card>A card without a title.</Card>
</div>
