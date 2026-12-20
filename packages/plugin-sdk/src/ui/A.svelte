<!--
	A link: underlined, so it is recognisable without colour. Callers pass resolved URLs (SvelteKit's
	`resolve()` for routes). A link inside a sentence stays as it is; one that stands alone (in a table cell, a
	list, below a text) takes `standalone`, which gives it the minimum target size for each pointer.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAnchorAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLAnchorAttributes & {
		href: string;
		/** The link is not part of a sentence: at least 24×24 px, and 44×44 px for touch. */
		standalone?: boolean;
		children: Snippet;
	};
	const {
		href,
		standalone = false,
		class: className,
		children,
		...rest
	}: Props = $props();
</script>

<!-- eslint-disable svelte/no-navigation-without-resolve -- callers pass resolved URLs -->
<a
	{href}
	class={cn(
		"text-primary-700 underline underline-offset-2 hover:text-primary-800 focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 dark:text-primary-400 dark:hover:text-primary-300",
		standalone &&
			"inline-flex min-h-6 min-w-6 items-center pointer-coarse:min-h-touch pointer-coarse:min-w-touch",
		className as string,
	)}
	{...rest}
>
	{@render children()}
</a>
<!-- eslint-enable svelte/no-navigation-without-resolve -->
