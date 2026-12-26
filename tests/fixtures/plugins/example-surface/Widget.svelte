<!-- A setting's control in its simplest form. -->
<script lang="ts">
	import type { SettingWidgetProps } from "@tingbok/plugin-sdk";
	import { Field, Input } from "@tingbok/plugin-sdk/ui";

	const { value, label, hint, error, onchange }: SettingWidgetProps = $props();
</script>

<Field {label} {hint} {error}>
	<Input {value} oninput={(event) => onchange(event.currentTarget.value)} />
</Field>
