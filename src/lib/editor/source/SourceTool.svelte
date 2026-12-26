<!-- A plugin's button in the source editor's toolbar (`Tool` of the `editor.toolbar.*` slots). -->
<script lang="ts">
	import type { EditorToolProps } from "@tingbok/plugin-sdk";
	import { Button } from "@tingbok/plugin-sdk/ui";

	const {
		label,
		onclick,
		pressed,
		disabled = false,
	}: EditorToolProps = $props();
</script>

<Button
	type="button"
	color="secondary"
	aria-pressed={pressed}
	{disabled}
	{onclick}
>
	{label}
</Button>
