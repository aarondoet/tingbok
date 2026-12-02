<!-- Gallery: fields with a label, a hint, an error and the required mark, around each text control. -->
<script lang="ts">
	import Field from "./Field.svelte";
	import Input from "./Input.svelte";
	import Label from "./Label.svelte";
	import Select from "./Select.svelte";
	import Textarea from "./Textarea.svelte";
</script>

<div class="grid max-w-sm gap-2">
	<Field label="Title" hint="Shown in the protocol list." required>
		<Input name="title" value="Board meeting" />
	</Field>
	<Field label="Email" error="Enter a valid email address.">
		<Input type="email" name="email" value="board@" />
	</Field>
	<Field label="Notes" hint="Markdown is allowed.">
		<Textarea name="notes" />
	</Field>
	<Field label="Meeting type" error={["Choose a type.", "You may not use it."]}>
		<Select name="type">
			<option value="">–</option>
			<option value="board">Board</option>
		</Select>
	</Field>
	<div class="flex flex-col gap-0.5">
		<Label for="example-standalone">Standalone label</Label>
		<Input id="example-standalone" placeholder="Search" type="search" />
	</div>
</div>
