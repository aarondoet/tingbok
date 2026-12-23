<!-- Test helper: a component that shows the props it was given, as JSON. -->
<script lang="ts">
	const props: Record<string, unknown> = $props();
</script>

<pre data-props>{JSON.stringify(props)}</pre>
