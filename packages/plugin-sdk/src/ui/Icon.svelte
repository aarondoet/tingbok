<!-- A decorative icon (hidden from screen readers); the text next to it carries the meaning. -->
<script lang="ts">
	import { type IconName, icons } from "./icons.ts";
	import { cn } from "./utils.ts";

	const { name, class: className }: { name: IconName; class?: string } =
		$props();
</script>

<svg
	aria-hidden="true"
	viewBox="0 0 16 16"
	class={cn("size-4 shrink-0 fill-current", className)}
>
	<path d={icons[name]} />
</svg>
