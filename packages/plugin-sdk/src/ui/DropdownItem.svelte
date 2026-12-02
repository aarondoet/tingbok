<!--
	An item of a `Dropdown`: a link with `href`, otherwise a button (`type="submit"` and `form` to
	submit a form). Choosing it closes the menu. `danger` marks destructive actions, which still
	confirm through `ConfirmDialog`.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type {
		HTMLAnchorAttributes,
		HTMLButtonAttributes,
	} from "svelte/elements";
	import { getMenu } from "./menu.ts";
	import { focusRing } from "./styles.ts";
	import { tv } from "./utils.ts";

	const item = tv({
		base: `flex min-h-control w-full items-center gap-1.5 rounded px-1.5 text-start text-sm no-underline hover:bg-fg/5 focus:bg-fg/10 disabled:cursor-not-allowed disabled:opacity-60 pointer-coarse:min-h-touch ${focusRing}`,
		variants: {
			danger: {
				true: "text-danger-700 dark:text-danger-400",
				false: "text-fg",
			},
		},
	});

	type Common = { danger?: boolean; children: Snippet };
	type Props =
		| (Common & HTMLAnchorAttributes & { href: string })
		| (Common & HTMLButtonAttributes & { href?: undefined });
	const {
		danger = false,
		class: className,
		onclick,
		children,
		...rest
	}: Props = $props();
	const close = getMenu();

	function onItemClick(event: MouseEvent & { currentTarget: HTMLElement }) {
		(onclick as ((event: MouseEvent) => void) | null | undefined)?.(event);
		close?.();
	}
</script>

{#if rest.href !== undefined}
	<!-- eslint-disable svelte/no-navigation-without-resolve -- callers pass resolved URLs -->
	<a
		role="menuitem"
		tabindex="-1"
		class={item({ danger, class: className as string })}
		onclick={onItemClick}
		{...rest as HTMLAnchorAttributes}
	>
		{@render children()}
	</a>
	<!-- eslint-enable svelte/no-navigation-without-resolve -->
{:else}
	<button
		type="button"
		role="menuitem"
		tabindex="-1"
		class={item({ danger, class: className as string })}
		onclick={onItemClick}
		{...rest as HTMLButtonAttributes}
	>
		{@render children()}
	</button>
{/if}
