<!--
	A panel that slides in from the start or the end of the screen, as a modal dialog (like `Modal`:
	inert page, focus kept inside and restored, Escape or a click on the backdrop closes). Bind `open`. Needs JavaScript.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import DialogFrame from "./DialogFrame.svelte";
	import { tv, type VariantProps } from "./utils.ts";

	const drawer = tv({
		base: "my-0 h-dvh max-h-none w-[min(20rem,calc(100vw-3rem))] max-w-none",
		variants: {
			side: {
				start: "me-auto ms-0 motion-safe:open:animate-fade-in",
				end: "ms-auto me-0 motion-safe:open:animate-fade-in",
			},
		},
		defaultVariants: { side: "end" },
	});

	type Props = VariantProps<typeof drawer> & {
		open?: boolean;
		/** The drawer's heading and accessible name, from a message. */
		title: string;
		class?: string;
		onclose?: () => void;
		children: Snippet;
		footer?: Snippet;
	};
	let { open = $bindable(false), side, ...rest }: Props = $props();
</script>

<DialogFrame bind:open frame={drawer({ side })} {...rest} />
