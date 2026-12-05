<!--
	Tabs (the ARIA tabs pattern, activated on focus): a tab list and one panel per tab, rendered by
	the `panel` snippet; only the selected panel is shown. The arrow keys, Home and End move between
	tabs. Bind `selected` to the chosen tab's id. Needs JavaScript to switch.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import { focusRing } from "./styles.ts";
	import { cn } from "./utils.ts";

	type Tab = { id: string; label: string };
	type Props = {
		/** The tab list's accessible name, from a message. */
		label: string;
		tabs: readonly Tab[];
		selected?: string;
		class?: string;
		panel: Snippet<[Tab]>;
	};
	let {
		label,
		tabs,
		selected = $bindable(),
		class: className,
		panel,
	}: Props = $props();
	const uid = $props.id();
	const current = $derived(
		tabs.some((tab) => tab.id === selected) ? selected : tabs[0]?.id,
	);
	let list: HTMLElement;

	function select(index: number) {
		selected = tabs[index]!.id;
		list.querySelectorAll<HTMLElement>('[role="tab"]')[index]!.focus();
	}

	function onclick(event: MouseEvent & { currentTarget: HTMLElement }) {
		selected = event.currentTarget.dataset.id;
	}

	function onkeydown(event: KeyboardEvent) {
		const index = tabs.findIndex((tab) => tab.id === current);
		const last = tabs.length - 1;
		const rtl = getComputedStyle(list).direction === "rtl";
		const forward = rtl ? "ArrowLeft" : "ArrowRight";
		const back = rtl ? "ArrowRight" : "ArrowLeft";
		const target =
			event.key === forward
				? index === last
					? 0
					: index + 1
				: event.key === back
					? index === 0
						? last
						: index - 1
					: event.key === "Home"
						? 0
						: event.key === "End"
							? last
							: undefined;
		if (target === undefined) return;
		event.preventDefault();
		select(target);
	}
</script>

<div class={cn("flex flex-col gap-3", className)}>
	<div
		bind:this={list}
		role="tablist"
		tabindex="-1"
		aria-label={label}
		class="flex gap-1 border-b border-border"
		{onkeydown}
	>
		{#each tabs as tab (tab.id)}
			<button
				type="button"
				role="tab"
				id={`${uid}-tab-${tab.id}`}
				aria-controls={`${uid}-panel-${tab.id}`}
				aria-selected={tab.id === current}
				tabindex={tab.id === current ? 0 : -1}
				data-id={tab.id}
				class={[
					`-mb-px min-h-control border-b-2 px-2.5 text-sm font-medium pointer-coarse:min-h-touch ${focusRing}`,
					tab.id === current
						? "border-primary-700 text-primary-700 dark:border-primary-400 dark:text-primary-400"
						: "border-transparent text-muted hover:text-fg",
				]}
				{onclick}
			>
				{tab.label}
			</button>
		{/each}
	</div>
	{#each tabs as tab (tab.id)}
		<div
			role="tabpanel"
			id={`${uid}-panel-${tab.id}`}
			aria-labelledby={`${uid}-tab-${tab.id}`}
			tabindex="0"
			hidden={tab.id !== current}
			class={`rounded-sm ${focusRing}`}
		>
			{@render panel(tab)}
		</div>
	{/each}
</div>
