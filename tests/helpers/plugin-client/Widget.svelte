<!-- Test helper: a custom settings widget; a click on its button reports the value "g-7". -->
<script lang="ts">
	const {
		value,
		label,
		onchange,
	}: { value: string; label: string; onchange: (value: string) => void } =
		$props();
</script>

<button type="button" onclick={() => onchange("g-7")}>{label}: {value}</button>
