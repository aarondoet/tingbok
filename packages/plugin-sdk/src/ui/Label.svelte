<!-- A label for a control: `for` names the control's id (a `Field` wires this itself). -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLLabelAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLLabelAttributes & { children: Snippet };
	const { class: className, children, ...rest }: Props = $props();
</script>

<label class={cn("text-sm font-medium text-fg", className as string)} {...rest}>
	{@render children()}
</label>
