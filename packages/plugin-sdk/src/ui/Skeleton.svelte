<!--
	A grey placeholder of the size of content that is still loading; hidden from screen readers
	(mark the loading container `aria-busy="true"`, or show a `Spinner` with a label). Set the size
	with `class` (default: one line of text). Pulses only for people who allow motion.
-->
<script lang="ts">
	import { cn } from "./utils.ts";

	const { class: className }: { class?: string } = $props();
</script>

<span
	aria-hidden="true"
	class={cn(
		"block h-4 w-full rounded bg-fg/10 motion-safe:animate-pulse",
		className,
	)}
></span>
