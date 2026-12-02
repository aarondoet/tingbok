<!--
	A column beside the main content for the section's own navigation or context (e.g. the
	sections of the admin area). `label` names it. The app shell places it beside the content on
	wide screens and inside the menu on small ones.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import { cn } from "@tingbok/plugin-sdk/ui";

	type Props = {
		/** The sidebar's accessible name, from a message. */
		label: string;
		class?: string;
		children: Snippet;
	};
	const { label, class: className, children }: Props = $props();
</script>

<aside aria-label={label} class={cn("flex flex-col gap-2 text-sm", className)}>
	{@render children()}
</aside>
