<!-- A component with a binding, which the tests of `lazy` load. -->
<script lang="ts">
	let { label, value = $bindable("") }: { label: string; value?: string } =
		$props();
</script>

<label>{label}<input bind:value /></label>
