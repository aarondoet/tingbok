<!-- Test helper: a component that renders its text. -->
<script lang="ts">
	const { text = "" }: { text?: string } = $props();
</script>

<span data-text>{text}</span>
