<!--
	A link: underlined, so it is recognisable without colour. Callers pass resolved URLs (SvelteKit's
	`resolve()` for routes).
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAnchorAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLAnchorAttributes & { href: string; children: Snippet };
	const { href, class: className, children, ...rest }: Props = $props();
</script>

<!-- eslint-disable svelte/no-navigation-without-resolve -- callers pass resolved URLs -->
<a
	{href}
	class={cn(
		"text-primary-700 underline underline-offset-2 hover:text-primary-800 focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 dark:text-primary-400 dark:hover:text-primary-300",
		className as string,
	)}
	{...rest}
>
	{@render children()}
</a>
<!-- eslint-enable svelte/no-navigation-without-resolve -->
