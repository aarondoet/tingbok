<!--
	A single-line text input (any text-like `type`). Inside a `Field` it takes the field's id,
	description, invalid and required state; its own attributes win over the field's.
-->
<script lang="ts">
	import type { HTMLInputAttributes } from "svelte/elements";
	import { getFieldControl, joinIds } from "./field.ts";
	import { controlFrame } from "./styles.ts";
	import { cn } from "./utils.ts";

	type Props = Omit<HTMLInputAttributes, "type"> & {
		type?:
			| "text"
			| "email"
			| "url"
			| "tel"
			| "search"
			| "password"
			| "number"
			| "time";
	};
	let {
		value = $bindable(),
		type = "text",
		class: className,
		"aria-describedby": describedBy,
		...rest
	}: Props = $props();
	const field = getFieldControl();
</script>

<input
	id={field?.id}
	aria-invalid={field?.invalid || undefined}
	required={field?.required || undefined}
	{type}
	bind:value
	aria-describedby={joinIds(field?.describedBy, describedBy)}
	class={cn(controlFrame, className as string)}
	{...rest}
/>
