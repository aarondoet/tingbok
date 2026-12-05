<!--
	A modal dialog in the middle of the screen (`<dialog>` with `showModal()`): the page behind it is
	inert, the focus stays inside and returns afterwards, Escape or a click on the backdrop closes it. Bind `open`. The `title`
	names it; actions go in `footer`. Needs JavaScript.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import DialogFrame from "./DialogFrame.svelte";

	type Props = {
		open?: boolean;
		/** The dialog's heading and accessible name, from a message. */
		title: string;
		class?: string;
		onclose?: () => void;
		children: Snippet;
		footer?: Snippet;
	};
	let { open = $bindable(false), ...rest }: Props = $props();
</script>

<DialogFrame
	bind:open
	frame="m-auto max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100vw-2rem))] rounded-lg motion-safe:open:animate-fade-in"
	{...rest}
/>
