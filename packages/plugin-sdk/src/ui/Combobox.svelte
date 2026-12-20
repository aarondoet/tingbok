<!--
	A text field with a list of choices that narrows as one types (the ARIA combobox pattern).
	Single choice (`selected` is one option) or `multiple` (`selected` is a list, shown as removable
	chips). The options are given (`options`, filtered here) or loaded by `search` as one types.
	Only listed options can be chosen; no free text. With `name`, the chosen values are sent with
	the surrounding form through hidden inputs (one per value; an empty one without a choice).
	Wired to a surrounding `Field` like `Input`. Needs JavaScript to choose.
-->
<script lang="ts">
	import { onDestroy, untrack } from "svelte";
	import type { HTMLInputAttributes } from "svelte/elements";
	import failedMessage from "virtual:i18n/m/ui_combobox_failed";
	import addMessage from "virtual:i18n/m/ui_combobox_add";
	import loadingMessage from "virtual:i18n/m/ui_combobox_loading";
	import noResultsMessage from "virtual:i18n/m/ui_combobox_no_results";
	import removeMessage from "virtual:i18n/m/ui_combobox_remove";
	import resultsMessage from "virtual:i18n/m/ui_combobox_results";
	import {
		type ComboboxOption,
		type ComboboxSearch,
		filterOptions,
		moveActive,
	} from "./combobox.ts";
	import { getFieldControl, joinIds } from "./field.ts";
	import IconButton from "./IconButton.svelte";
	import { controlFrame } from "./styles.ts";
	import { cn } from "./utils.ts";

	type Common = Omit<
		HTMLInputAttributes,
		"type" | "value" | "multiple" | "role" | "children"
	> & {
		/** The options to choose from, filtered by the typed text. */
		options?: readonly ComboboxOption[];
		/** Loads the options for the typed text instead (after a short pause in typing). */
		search?: ComboboxSearch;
		/** Waiting time after the last keystroke before `search` runs, in milliseconds. */
		searchDelay?: number;
		/**
		 * Free text: a typed name that is not an option can be chosen too (an "Add" entry, or Enter with no
		 * option active). The chosen value is the typed text. For names that may not be listed yet.
		 */
		allowNew?: boolean;
	};
	type Props = Common &
		(
			| { multiple?: false; selected?: ComboboxOption | undefined }
			| { multiple: true; selected?: ComboboxOption[] }
		);

	let {
		options = [],
		search,
		searchDelay = 200,
		allowNew = false,
		multiple = false,
		selected = $bindable(),
		name,
		disabled,
		class: className,
		"aria-describedby": describedBy,
		"aria-labelledby": labelledBy,
		"aria-label": ariaLabel,
		...rest
	}: Props = $props();

	const field = getFieldControl();
	const uid = $props.id();
	const inputId = $derived(field?.id ?? `${uid}-input`);
	const listId = `${uid}-list`;
	const anchor = `--combobox-${uid}`;

	const chosen = $derived<readonly ComboboxOption[]>(
		multiple
			? ((selected as ComboboxOption[] | undefined) ?? [])
			: selected
				? [selected as ComboboxOption]
				: [],
	);
	const values = $derived(new Set(chosen.map((option) => option.value)));

	// The input's text: the chosen label (single choice) or what is being typed.
	let query = $state(
		untrack(() =>
			multiple ? "" : ((selected as ComboboxOption | undefined)?.label ?? ""),
		),
	);
	let open = $state(false);
	let active = $state(-1);
	let loaded = $state<readonly ComboboxOption[]>([]);
	let loading = $state(false);
	let failed = $state(false);

	let input: HTMLInputElement;
	let list: HTMLElement;

	// A single choice's own label shows all options again, not just itself.
	const filterText = $derived(
		!multiple && query === (selected as ComboboxOption | undefined)?.label
			? ""
			: query,
	);
	const found = $derived(search ? loaded : filterOptions(options, filterText));
	// The typed text as a choice of its own, when free text is allowed and it is not an option or chosen.
	const typed = $derived(filterText.trim());
	const offersNew = $derived(
		allowNew &&
			typed !== "" &&
			!values.has(typed) &&
			!found.some(
				(option) =>
					option.value === typed ||
					option.label.toLowerCase() === typed.toLowerCase(),
			),
	);
	const results = $derived(
		offersNew ? [...found, { value: typed, label: typed }] : found,
	);
	// The index of the "Add" entry in `results`, or -1.
	const newIndex = $derived(offersNew ? results.length - 1 : -1);
	const activeId = $derived(
		open && active >= 0 ? `${uid}-option-${active}` : undefined,
	);

	let timer: ReturnType<typeof setTimeout> | undefined;
	let controller: AbortController | undefined;

	function load() {
		if (!search) return;
		clearTimeout(timer);
		controller?.abort();
		loading = true;
		failed = false;
		const text = filterText;
		const run = search;
		timer = setTimeout(async () => {
			const current = new AbortController();
			controller = current;
			try {
				const found = await run(text, current.signal);
				if (current.signal.aborted) return;
				loaded = found;
			} catch {
				if (current.signal.aborted) return;
				loaded = [];
				failed = true;
			}
			loading = false;
			active = -1;
		}, searchDelay);
	}

	onDestroy(() => {
		clearTimeout(timer);
		controller?.abort();
	});

	function show() {
		if (open || disabled) return;
		open = true;
		active = -1;
		list.showPopover();
		load();
	}

	function hide() {
		if (!open) return;
		open = false;
		active = -1;
		list.hidePopover();
	}

	function choose(option: ComboboxOption) {
		if (option.disabled) return;
		if (multiple) {
			selected = values.has(option.value)
				? chosen.filter((other) => other.value !== option.value)
				: [...chosen, option];
			query = "";
			active = -1;
			load();
		} else {
			selected = option;
			query = option.label;
			hide();
		}
	}

	function remove(option: ComboboxOption) {
		selected = chosen.filter((other) => other.value !== option.value);
		input.focus();
	}

	function oninput() {
		active = -1;
		if (open) load();
		else show();
	}

	function onkeydown(event: KeyboardEvent) {
		switch (event.key) {
			case "ArrowDown":
			case "ArrowUp": {
				event.preventDefault();
				if (!open) {
					show();
					if (event.altKey) return;
				}
				active = moveActive(
					results,
					active,
					event.key === "ArrowDown" ? 1 : -1,
				);
				document
					.getElementById(`${uid}-option-${active}`)
					?.scrollIntoView({ block: "nearest" });
				return;
			}
			case "Enter":
				if (open && active >= 0) {
					event.preventDefault();
					choose(results[active]!);
				} else if (open && offersNew) {
					event.preventDefault();
					choose(results[newIndex]!);
				}
				return;
			case "Escape":
				event.preventDefault();
				if (open) hide();
				else if (!multiple) {
					selected = undefined;
					query = "";
				}
				return;
			case "Backspace":
				if (multiple && query === "" && chosen.length > 0) {
					selected = chosen.slice(0, -1);
				}
				return;
			case "Tab":
				hide();
				return;
		}
	}

	// Leaving the combobox closes the list; a single choice shows its label again, or is cleared
	// when its text was deleted.
	function onfocusout(event: FocusEvent) {
		const target = event.relatedTarget as Node | null;
		if (target && event.currentTarget instanceof Node) {
			if (event.currentTarget.contains(target) || list.contains(target)) return;
		}
		hide();
		if (multiple) query = "";
		else if (query.trim() === "") selected = undefined;
		else query = (selected as ComboboxOption | undefined)?.label ?? "";
	}

	// Keeps the focus in the input when an option is pressed.
	function keepFocus(event: MouseEvent) {
		event.preventDefault();
	}

	function onOptionClick(event: MouseEvent) {
		const index = Number((event.currentTarget as HTMLElement).dataset.index);
		choose(results[index]!);
	}

	function onRemoveClick(event: MouseEvent) {
		const value = (event.currentTarget as HTMLElement).dataset.value;
		remove(chosen.find((option) => option.value === value)!);
	}

	const note = $derived(open && (loading || failed || results.length === 0));
	const status = $derived(
		!open
			? ""
			: loading
				? loadingMessage()
				: failed
					? failedMessage()
					: results.length === 0
						? noResultsMessage()
						: resultsMessage({ count: results.length }),
	);
</script>

<div
	class={cn(
		`${controlFrame} flex flex-wrap items-center gap-1 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary-600`,
		className as string,
	)}
	style:anchor-name={anchor}
	aria-invalid={field?.invalid || undefined}
	{onfocusout}
>
	{#each chosen as option (option.value)}
		{#if multiple}
			<span
				class="inline-flex items-center gap-0.5 rounded bg-fg/10 ps-1 text-xs"
			>
				<span>{option.label}</span>
				<IconButton
					label={removeMessage({ label: option.label })}
					data-value={option.value}
					tabindex={-1}
					disabled={disabled ?? undefined}
					class="size-5 min-h-0 min-w-0 pointer-coarse:size-8"
					onclick={onRemoveClick}
				>
					{#snippet icon()}
						<svg viewBox="0 0 16 16" class="fill-current">
							<path
								d="M4.3 3.2 8 6.9l3.7-3.7 1.1 1.1L9.1 8l3.7 3.7-1.1 1.1L8 9.1l-3.7 3.7-1.1-1.1L6.9 8 3.2 4.3z"
							/>
						</svg>
					{/snippet}
				</IconButton>
			</span>
		{/if}
		{#if name}
			<input type="hidden" {name} value={option.value} />
		{/if}
	{/each}
	{#if name && !multiple && chosen.length === 0}
		<input type="hidden" {name} value="" />
	{/if}
	<input
		bind:this={input}
		bind:value={query}
		id={inputId}
		type="text"
		role="combobox"
		autocomplete="off"
		aria-autocomplete="list"
		aria-expanded={open}
		aria-controls={listId}
		aria-activedescendant={activeId}
		aria-invalid={field?.invalid || undefined}
		aria-required={field?.required || undefined}
		aria-describedby={joinIds(field?.describedBy, describedBy)}
		aria-labelledby={labelledBy}
		aria-label={ariaLabel}
		{disabled}
		class="min-h-6 min-w-16 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-muted disabled:cursor-not-allowed pointer-coarse:min-h-touch"
		{oninput}
		{onkeydown}
		onclick={show}
		{...rest}
	/>
</div>
<div
	bind:this={list}
	popover="manual"
	class="m-0 max-h-60 overflow-y-auto rounded border border-control bg-surface p-1 text-sm text-fg shadow-md"
	style:position-anchor={anchor}
	style:inset="auto"
	style:position-area="block-end span-inline-end"
	style:position-try-fallbacks="flip-block"
	style:min-width="anchor-size(width)"
	style:margin-block-start="2px"
>
	<ul
		id={listId}
		role="listbox"
		aria-labelledby={labelledBy ?? field?.labelId}
		aria-label={labelledBy || field ? undefined : ariaLabel}
		aria-multiselectable={multiple || undefined}
		aria-busy={loading || undefined}
	>
		{#each results as option, index (option.value)}
			<!-- svelte-ignore a11y_click_events_have_key_events (the input handles the keys, aria-activedescendant points here) -->
			<li
				id={`${uid}-option-${index}`}
				role="option"
				aria-selected={values.has(option.value)}
				aria-disabled={option.disabled || undefined}
				data-index={index}
				class={[
					"flex min-h-control cursor-pointer items-center gap-1 rounded px-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-60 pointer-coarse:min-h-touch",
					index === active && "bg-primary-700 text-white",
					index !== active && "hover:bg-fg/5",
				]}
				onmousedown={keepFocus}
				onclick={onOptionClick}
			>
				<svg
					aria-hidden="true"
					viewBox="0 0 16 16"
					class={[
						"size-3 shrink-0 fill-current",
						!values.has(option.value) && "invisible",
					]}
				>
					<path d="m6.2 11.6-3.5-3.5 1.1-1.1 2.4 2.4 6-6 1.1 1.1z" />
				</svg>
				<span>
					{index === newIndex
						? addMessage({ text: option.label })
						: option.label}
				</span>
			</li>
		{/each}
	</ul>
	<p class="px-2 py-0.5 text-muted" hidden={!note}>{status}</p>
</div>
<span role="status" class="sr-only">{status}</span>
