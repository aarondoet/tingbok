<!-- Gallery: checkboxes (one mixed), radios in a group field, a switch, and disabled ones. -->
<script lang="ts">
	import Checkbox from "./Checkbox.svelte";
	import Field from "./Field.svelte";
	import Radio from "./Radio.svelte";
	import Toggle from "./Toggle.svelte";

	let status = $state("open");
</script>

<div class="grid max-w-sm gap-2">
	<Field label="Notify" group hint="Who gets an email.">
		<Checkbox name="notify" value="chair" checked>The chair</Checkbox>
		<Checkbox name="notify" value="all" indeterminate>Everyone</Checkbox>
		<Checkbox name="notify" value="none" disabled>Nobody</Checkbox>
	</Field>
	<Field label="Status" group error="Choose a status.">
		<Radio name="status" value="open" bind:group={status}>Open</Radio>
		<Radio name="status" value="done" bind:group={status}>Done</Radio>
		<Radio name="status" value="gone" disabled>Gone</Radio>
	</Field>
	<Toggle name="public">Public</Toggle>
	<Toggle name="locked" checked disabled>Locked</Toggle>
</div>
