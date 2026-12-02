<!-- Gallery: a menu with a link, an action and a destructive action. -->
<script lang="ts">
	import Button from "./Button.svelte";
	import Dropdown from "./Dropdown.svelte";
	import DropdownItem from "./DropdownItem.svelte";

	let chosen = $state("");
	const duplicate = () => (chosen = "duplicate");
	const remove = () => (chosen = "delete");
</script>

<Dropdown label="Protocol actions">
	{#snippet trigger(props)}
		<Button type="button" color="secondary" {...props}>Actions</Button>
	{/snippet}
	<DropdownItem href="#history">Show history</DropdownItem>
	<DropdownItem onclick={duplicate}>Duplicate</DropdownItem>
	<DropdownItem disabled>Publish</DropdownItem>
	<DropdownItem danger onclick={remove}>Delete…</DropdownItem>
</Dropdown>
<p data-testid="chosen">{chosen}</p>
