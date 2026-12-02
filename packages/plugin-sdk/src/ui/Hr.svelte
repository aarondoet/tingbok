<!-- A thematic break. -->
<script lang="ts">
	import type { HTMLAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLAttributes<HTMLHRElement>;
	const { class: className, ...rest }: Props = $props();
</script>

<hr class={cn("border-border", className as string)} {...rest} />
