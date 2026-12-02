<!-- A multi-line text input; wired to a surrounding `Field` like `Input`. -->
<script lang="ts">
	import type { HTMLTextareaAttributes } from "svelte/elements";
	import { getFieldControl, joinIds } from "./field.ts";
	import { controlFrame } from "./styles.ts";
	import { cn } from "./utils.ts";

	let {
		value = $bindable(),
		rows = 3,
		class: className,
		"aria-describedby": describedBy,
		...rest
	}: HTMLTextareaAttributes = $props();
	const field = getFieldControl();
</script>

<textarea
	id={field?.id}
	aria-invalid={field?.invalid || undefined}
	required={field?.required || undefined}
	{rows}
	bind:value
	aria-describedby={joinIds(field?.describedBy, describedBy)}
	class={cn(`${controlFrame} py-0.5`, className as string)}
	{...rest}></textarea>
