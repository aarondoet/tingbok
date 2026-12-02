<!-- Test harness: text controls in fields, with their bound values shown. -->
<script lang="ts">
	import Field from "../../../packages/plugin-sdk/src/ui/Field.svelte";
	import Input from "../../../packages/plugin-sdk/src/ui/Input.svelte";
	import Select from "../../../packages/plugin-sdk/src/ui/Select.svelte";
	import Textarea from "../../../packages/plugin-sdk/src/ui/Textarea.svelte";

	const { error }: { error?: string } = $props();
	let name = $state("");
	let notes = $state("");
	let kind = $state("a");
</script>

<Field label="Name" {error} id="own-id">
	<Input bind:value={name} aria-describedby="extra" />
</Field>
<p id="extra">Extra</p>
<Field label="Notes"><Textarea bind:value={notes} /></Field>
<Field label="Kind">
	<Select bind:value={kind}>
		<option value="a">A</option>
		<option value="b">B</option>
	</Select>
</Field>
<p data-testid="values">{`${name}|${notes}|${kind}`}</p>
