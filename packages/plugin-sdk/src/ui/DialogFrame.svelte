<!--
	The shared frame of `Modal` and `Drawer`: a native `<dialog>` shown as a modal while `open`,
	titled by its heading, with a close button. Closing it (Escape, the close button or `open =
	false`) sets `open` to false and calls `onclose`.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import close from "virtual:i18n/m/ui_close";
	import { openModal } from "./dialog.ts";
	import IconButton from "./IconButton.svelte";
	import Icon from "./Icon.svelte";
	import { cn } from "./utils.ts";

	type Props = {
		open: boolean;
		title: string;
		frame: string;
		class?: string;
		onclose?: () => void;
		children: Snippet;
		footer?: Snippet;
	};
	let {
		open = $bindable(),
		title,
		frame,
		class: className,
		onclose,
		children,
		footer,
	}: Props = $props();

	const id = $props.id();
	let dialog: HTMLDialogElement;

	$effect(() => {
		if (open) openModal(dialog);
		else if (dialog.open) dialog.close();
	});

	function onClose() {
		open = false;
		onclose?.();
	}

	function onCloseClick() {
		dialog.close();
	}
</script>

<dialog
	bind:this={dialog}
	aria-labelledby={`${id}-title`}
	class={cn(
		"flex-col gap-2 bg-surface p-3 text-sm text-fg shadow-xl backdrop:bg-black/50 open:flex",
		frame,
		className,
	)}
	onclose={onClose}
>
	<header class="flex items-start justify-between gap-2">
		<h2 id={`${id}-title`} class="text-base font-semibold">{title}</h2>
		<IconButton label={close()} class="-me-1 -mt-0.5" onclick={onCloseClick}>
			{#snippet icon()}<Icon name="close" />{/snippet}
		</IconButton>
	</header>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard users scroll a long dialog) -->
	<div class="min-h-0 flex-1 overflow-y-auto" tabindex="0">
		{@render children()}
	</div>
	{#if footer}
		<footer class="flex flex-wrap justify-end gap-1">{@render footer()}</footer>
	{/if}
</dialog>
