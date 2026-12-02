<!--
	Shows that something is loading. `label` (required) is announced ("Loading protocols…"). It
	turns only for people who allow motion; otherwise it stands still.
-->
<script lang="ts">
	import { cn } from "./utils.ts";

	type Props = { label: string; class?: string };
	const { label, class: className }: Props = $props();
</script>

<span role="status" class={cn("inline-flex items-center", className)}>
	<svg
		aria-hidden="true"
		viewBox="0 0 16 16"
		class="size-4 motion-safe:animate-spin"
		fill="none"
	>
		<circle
			cx="8"
			cy="8"
			r="6.5"
			stroke="currentColor"
			stroke-opacity=".25"
			stroke-width="2"
		/><path
			d="M8 1.5A6.5 6.5 0 0 1 14.5 8"
			stroke="currentColor"
			stroke-width="2"
		/>
	</svg>
	<span class="sr-only">{label}</span>
</span>
