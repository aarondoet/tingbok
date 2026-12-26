<!--
	A decorative icon (hidden from screen readers); the text next to it carries the meaning. `name` is a name
	of the SDK's set, or the path data of a drawing of your own in a 16 × 16 view box. An unknown name draws
	nothing.
-->
<script lang="ts">
	import { type IconName, iconPath } from "./icons.ts";
	import { cn } from "./utils.ts";

	const {
		name,
		class: className,
	}: { name: IconName | (string & {}); class?: string } = $props();

	const path = $derived(iconPath(name));
</script>

{#if path !== undefined}
	<svg
		aria-hidden="true"
		viewBox="0 0 16 16"
		class={cn("size-4 shrink-0 fill-current", className)}
	>
		<path d={path} />
	</svg>
{/if}
