<!-- The control of a field in the visual editor's forms, in its simplest form. -->
<script lang="ts">
	import type { FieldWidgetProps } from "@tingbok/plugin-sdk";
	import { Input } from "@tingbok/plugin-sdk/ui";

	const { id, value, required, onchange }: FieldWidgetProps = $props();
</script>

<Input
	{id}
	{required}
	value={value === undefined ? "" : String(value)}
	data-surface="field"
	onchange={(event) => onchange(event.currentTarget.value || undefined)}
/>
