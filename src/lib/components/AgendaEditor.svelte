<!--
	The default agenda of a meeting type, one list of items: each has a title and optional text. The
	items are form fields named `${name}[i].title` and `${name}[i].content`, so the form sends them
	without JavaScript, as they were rendered. With JavaScript, items can be added, removed and moved
	up or down with buttons (no drag and drop, so every move works from the keyboard).
-->
<script lang="ts">
	import { onMount } from "svelte";
	import {
		Button,
		Field,
		IconButton,
		Input,
		Textarea,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { FieldNamer } from "#lib/remote/field-names.ts";

	export type AgendaRow = { title: string; content: string };

	type Row = AgendaRow & { key: number };

	type Props = {
		/** The field names' prefix: `agendaStart` or `agendaEnd`. */
		name: string;
		/** The section's heading. */
		legend: string;
		items: AgendaRow[];
		/** The validation problems of the whole list, from the form. */
		error?: string[];
		/** Names a field for the form (see `FieldNamer`); the path by default. */
		named?: FieldNamer;
	};
	let {
		name,
		legend,
		items,
		error,
		named = (path: string) => path,
	}: Props = $props();

	let nextKey = 0;
	// The rows, each with a key that stays with it when the list moves.
	// The rows start from the given items; after that the editor owns them.
	// svelte-ignore state_referenced_locally
	let rows: Row[] = $state(items.map((item) => ({ ...item, key: nextKey++ })));

	// The buttons that change the list need JavaScript; without it the rows are plain fields.
	let mounted = $state(false);
	onMount(() => {
		mounted = true;
	});

	function add() {
		rows.push({ title: "", content: "", key: nextKey++ });
	}

	function remove(index: number) {
		rows.splice(index, 1);
	}

	// The first row's up button and the last row's down button are disabled, so the target is in the list.
	function move(index: number, by: number) {
		const target = index + by;
		[rows[index], rows[target]] = [rows[target]!, rows[index]!];
	}
</script>

<fieldset class="grid gap-1.5 rounded border border-control p-1.5">
	<legend class="px-0.5 text-sm font-medium text-fg">{legend}</legend>
	{#if error && error.length > 0}
		{#each error as message, index (index)}
			<p class="text-sm text-danger-700">{message}</p>
		{/each}
	{/if}
	{#each rows as row, index (row.key)}
		<div class="grid gap-1 rounded bg-fg/5 p-1" data-row>
			<Field label={m.agenda_editor_item_title()} required>
				<Input name={named(`${name}[${index}].title`)} value={row.title} />
			</Field>
			<Field label={m.agenda_editor_item_content()}>
				<Textarea
					name={named(`${name}[${index}].content`)}
					value={row.content}
					rows={2}
				/>
			</Field>
			{#if mounted}
				<div class="flex flex-wrap gap-1">
					<IconButton
						label={m.agenda_editor_up({ position: index + 1 })}
						disabled={index === 0}
						onclick={() => move(index, -1)}
					>
						{#snippet icon()}↑{/snippet}
					</IconButton>
					<IconButton
						label={m.agenda_editor_down({ position: index + 1 })}
						disabled={index === rows.length - 1}
						onclick={() => move(index, 1)}
					>
						{#snippet icon()}↓{/snippet}
					</IconButton>
					<Button type="button" color="danger" onclick={() => remove(index)}>
						{m.agenda_editor_remove({ position: index + 1 })}
					</Button>
				</div>
			{/if}
		</div>
	{:else}
		<p class="text-sm text-muted">{m.agenda_editor_empty()}</p>
	{/each}
	{#if mounted}
		<div>
			<Button type="button" onclick={add}>{m.agenda_editor_add()}</Button>
		</div>
	{/if}
</fieldset>
