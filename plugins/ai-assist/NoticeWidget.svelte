<!-- The control for the notice of the administrators: several lines, which people see as they were typed. -->
<script lang="ts">
	import type { SettingWidgetProps } from "@tingbok/plugin-sdk";
	import { Field, Textarea } from "@tingbok/plugin-sdk/ui";
	import { NOTICE_MAX } from "./types.ts";

	const { value, label, hint, error, onchange }: SettingWidgetProps = $props();
</script>

<Field {label} {hint} {error}>
	<Textarea
		{value}
		rows={8}
		maxlength={NOTICE_MAX}
		oninput={(event) => onchange(event.currentTarget.value)}
	/>
</Field>
