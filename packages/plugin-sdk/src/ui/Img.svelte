<!--
	An image. `alt` is required: describe the image, or pass "" for a purely decorative one.
-->
<script lang="ts">
	import type { HTMLImgAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLImgAttributes & { src: string; alt: string };
	const { src, alt, class: className, ...rest }: Props = $props();
</script>

<img
	{src}
	{alt}
	class={cn("h-auto max-w-full", className as string)}
	{...rest}
/>
