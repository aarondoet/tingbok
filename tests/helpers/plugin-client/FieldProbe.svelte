<!-- Test helper: a plugin's control of a field. It shows what it was given, and fails for the value `fail`. -->
<script lang="ts">
	import { getContext, untrack } from "svelte";
	import type { FieldWidgetProps } from "@tingbok/plugin-sdk";
	import { SCOPE_CONTEXT } from "@tingbok/plugin-sdk/client";

	const {
		id,
		value,
		required,
		onchange,
		protocolId,
		locale,
		timeZone,
	}: FieldWidgetProps = $props();

	const text = $derived.by(() => {
		if (value === "fail") throw new Error("cannot show this value");
		return String(value);
	});
	const first = untrack(() => text);
	const given = [getContext(SCOPE_CONTEXT), getContext("from")];
</script>

<input
	{id}
	value={text}
	data-first={first}
	data-probe={[...given, protocolId, locale, timeZone, required].join(" ")}
	onchange={(event) => onchange(event.currentTarget.value)}
/>
