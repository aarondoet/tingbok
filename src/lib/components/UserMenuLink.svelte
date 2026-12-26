<!-- An entry of the user area where it is not a menu: a plain link in the menu of small screens. -->
<script lang="ts">
	import type { Snippet } from "svelte";

	const { href, children }: { href: string; children: Snippet } = $props();

	const link =
		"flex min-h-control items-center rounded px-2 text-sm font-medium hover:bg-fg/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 pointer-coarse:min-h-touch";
</script>

<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the caller passes a resolved URL -->
<a {href} class={link}>{@render children()}</a>
