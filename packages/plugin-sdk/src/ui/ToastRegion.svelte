<!--
	Shows the toasts of `toast()` at the bottom of the screen and announces them: information and
	success politely, errors at once. Place it once, in the root layout. The live regions exist from
	the start, so screen readers notice what is added.
-->
<script lang="ts">
	import close from "virtual:i18n/m/ui_close";
	import notifications from "virtual:i18n/m/ui_notifications";
	import Icon from "./Icon.svelte";
	import IconButton from "./IconButton.svelte";
	import {
		dismiss,
		pauseToasts,
		resumeToasts,
		type Toast,
		toasts,
	} from "./toast.svelte.ts";

	const polite = $derived(toasts.filter((entry) => entry.kind !== "error"));
	const urgent = $derived(toasts.filter((entry) => entry.kind === "error"));

	function onClose(event: MouseEvent & { currentTarget: HTMLElement }) {
		dismiss(Number(event.currentTarget.dataset.id));
	}

	let region: HTMLElement;

	function onfocusout(event: FocusEvent) {
		if (!region.contains(event.relatedTarget as Node | null)) {
			resumeToasts();
		}
	}
</script>

{#snippet item(entry: Toast)}
	<div
		class={[
			"pointer-events-auto flex w-full items-start gap-2 rounded border bg-surface p-2 text-sm text-fg shadow-lg motion-safe:animate-fade-in",
			entry.kind === "error"
				? "border-danger-700 dark:border-danger-400"
				: "border-border",
		]}
	>
		<Icon
			name={entry.kind === "info"
				? "info"
				: entry.kind === "success"
					? "success"
					: "danger"}
			class={[
				"mt-0.5",
				entry.kind === "info" && "text-primary-700 dark:text-primary-400",
				entry.kind === "success" && "text-green-700 dark:text-green-400",
				entry.kind === "error" && "text-danger-700 dark:text-danger-400",
			]
				.filter(Boolean)
				.join(" ")}
		/>
		<p class="flex-1">{entry.text}</p>
		<IconButton
			label={close()}
			data-id={entry.id}
			class="-my-0.5"
			onclick={onClose}
		>
			{#snippet icon()}<Icon name="close" />{/snippet}
		</IconButton>
	</div>
{/snippet}

<section
	bind:this={region}
	aria-label={notifications()}
	class="pointer-events-none fixed inset-x-2 bottom-2 z-50 flex flex-col items-end gap-1 sm:start-auto sm:w-80"
	onpointerenter={pauseToasts}
	onpointerleave={resumeToasts}
	onfocusin={pauseToasts}
	{onfocusout}
>
	<div role="alert" class="flex w-full flex-col gap-1">
		{#each urgent as entry (entry.id)}{@render item(entry)}{/each}
	</div>
	<div role="status" class="flex w-full flex-col gap-1">
		{#each polite as entry (entry.id)}{@render item(entry)}{/each}
	</div>
</section>
