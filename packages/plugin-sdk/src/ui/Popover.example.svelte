<!-- Gallery: a popover with a little form. -->
<script lang="ts">
	import Button from "./Button.svelte";
	import Field from "./Field.svelte";
	import Input from "./Input.svelte";
	import Popover from "./Popover.svelte";
</script>

<Popover label="Filter">
	{#snippet trigger(props)}
		<Button type="button" color="secondary" {...props}>Filter</Button>
	{/snippet}
	<Field label="Title contains"><Input name="q" /></Field>
</Popover>
