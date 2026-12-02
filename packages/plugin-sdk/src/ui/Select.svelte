<!-- A native select; the options are its children. Wired to a surrounding `Field` like `Input`. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLSelectAttributes } from "svelte/elements";
	import { getFieldControl, joinIds } from "./field.ts";
	import { controlFrame } from "./styles.ts";
	import { cn } from "./utils.ts";

	type Props = HTMLSelectAttributes & { children: Snippet };
	let {
		value = $bindable(),
		class: className,
		"aria-describedby": describedBy,
		children,
		...rest
	}: Props = $props();
	const field = getFieldControl();
</script>

<select
	id={field?.id}
	aria-invalid={field?.invalid || undefined}
	required={field?.required || undefined}
	bind:value
	aria-describedby={joinIds(field?.describedBy, describedBy)}
	class={cn(`${controlFrame} pe-1`, className as string)}
	{...rest}
>
	{@render children()}
</select>
