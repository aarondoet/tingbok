<!--
	The filter for people and groups by their handles: a text with commas between them, which works without
	JavaScript. A plugin that knows the people may replace it with a picker.
-->
<script lang="ts">
	import { Input } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";

	const { name, value }: { name: string; value: string } = $props();
</script>

<Input {name} {value} placeholder={m.handles_placeholder()} />
