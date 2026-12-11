<!--
	The declared metadata fields of a meeting type (§5.2): each has a key, a kind, whether it is
	required, a label in every available language and, for an enum, its options (a value and a label
	per language). The fields are named `${name}[i].key`, `${name}[i].label.<tag>` and so on; a language
	tag's `-` is written as `_` in the name (a tag is not a valid field name), and the schema turns it
	back. Without JavaScript the rows are plain fields; with it, fields and options can be added,
	removed and moved with buttons.
-->
<script lang="ts">
	import { onMount } from "svelte";
	import {
		Button,
		Checkbox,
		Field,
		IconButton,
		Input,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { FieldNamer } from "#lib/remote/field-names.ts";

	export type LanguageChoice = { tag: string; label: string };
	export type OptionRow = { value: string; label: Record<string, string> };
	export type FieldRow = {
		key: string;
		kind: string;
		required: boolean;
		label: Record<string, string>;
		options: OptionRow[];
	};

	type KeyedOption = OptionRow & { uid: number };
	// `uid` identifies a row for the list; `key` is the field's own key.
	type Row = Omit<FieldRow, "options"> & {
		uid: number;
		options: KeyedOption[];
	};

	type Props = {
		name: string;
		legend: string;
		fields: FieldRow[];
		languages: LanguageChoice[];
		/** The kinds to offer, each with its name. */
		kinds: { value: string; label: string }[];
		error?: string[];
		/** Names a field for the form (see `FieldNamer`); the path by default. */
		named?: FieldNamer;
	};
	let {
		name,
		legend,
		fields,
		languages,
		kinds,
		error,
		named = (path: string) => path,
	}: Props = $props();

	let nextKey = 0;
	const keyed = (option: OptionRow): KeyedOption => ({
		...option,
		uid: nextKey++,
	});
	// The rows start from the given items; after that the editor owns them.
	// svelte-ignore state_referenced_locally
	let rows: Row[] = $state(
		fields.map((field) => ({
			...field,
			uid: nextKey++,
			options: field.options.map(keyed),
		})),
	);

	let mounted = $state(false);
	onMount(() => {
		mounted = true;
	});

	/** The name part of a language tag (`pt-BR` is written `pt_BR`). */
	const part = (tag: string) => tag.replaceAll("-", "_");

	function addField() {
		rows.push({
			uid: nextKey++,
			key: "",
			kind: "text",
			required: false,
			label: {},
			options: [],
		});
	}

	function removeField(index: number) {
		rows.splice(index, 1);
	}

	// The first row's up button and the last row's down button are disabled, so the target is in the list.
	function moveField(index: number, by: number) {
		const target = index + by;
		[rows[index], rows[target]] = [rows[target]!, rows[index]!];
	}

	function addOption(row: Row) {
		row.options.push(keyed({ value: "", label: {} }));
	}

	function removeOption(row: Row, index: number) {
		row.options.splice(index, 1);
	}
</script>

<fieldset class="grid gap-1.5 rounded border border-control p-1.5">
	<legend class="px-0.5 text-sm font-medium text-fg">{legend}</legend>
	{#if error && error.length > 0}
		{#each error as message, index (index)}
			<p class="text-sm text-danger-700">{message}</p>
		{/each}
	{/if}
	{#each rows as row, index (row.uid)}
		<div class="grid gap-1 rounded bg-fg/5 p-1" data-row>
			<div class="grid gap-1 sm:grid-cols-3">
				<Field label={m.fields_editor_key()} required>
					<Input name={named(`${name}[${index}].key`)} value={row.key} />
				</Field>
				<Field label={m.fields_editor_kind()} required>
					<Select name={named(`${name}[${index}].kind`)} bind:value={row.kind}>
						{#each kinds as kind (kind.value)}
							<!-- The value is spread: a plain `value={…}` makes Svelte add a fallback for a missing value, which can never be taken. -->
							<option {...{ value: kind.value }}>{kind.label}</option>
						{/each}
					</Select>
				</Field>
				<div class="self-end">
					<Checkbox
						name={named(`${name}[${index}].required`)}
						checked={row.required}
					>
						{m.fields_editor_required()}
					</Checkbox>
				</div>
			</div>
			<div class="grid gap-1 sm:grid-cols-2">
				{#each languages as language (language.tag)}
					<Field label={m.fields_editor_label({ language: language.label })}>
						<Input
							name={named(`${name}[${index}].label.${part(language.tag)}`)}
							value={row.label[language.tag] ?? ""}
						/>
					</Field>
				{/each}
			</div>
			{#if row.kind === "enum"}
				<fieldset class="grid gap-1 rounded border border-control p-1">
					<legend class="px-0.5 text-sm text-fg">
						{m.fields_editor_options()}
					</legend>
					{#each row.options as option, optionIndex (option.uid)}
						<div class="grid gap-1 sm:grid-cols-2" data-option>
							<Field label={m.fields_editor_option_value()}>
								<Input
									name={named(
										`${name}[${index}].options[${optionIndex}].value`,
									)}
									value={option.value}
								/>
							</Field>
							{#each languages as language (language.tag)}
								<Field
									label={m.fields_editor_label({ language: language.label })}
								>
									<Input
										name={named(
											`${name}[${index}].options[${optionIndex}].label.${part(language.tag)}`,
										)}
										value={option.label[language.tag] ?? ""}
									/>
								</Field>
							{/each}
							{#if mounted}
								<div>
									<Button
										type="button"
										color="danger"
										onclick={() => removeOption(row, optionIndex)}
									>
										{m.fields_editor_option_remove({
											position: optionIndex + 1,
										})}
									</Button>
								</div>
							{/if}
						</div>
					{:else}
						<p class="text-sm text-muted">{m.fields_editor_options_none()}</p>
					{/each}
					{#if mounted}
						<div>
							<Button type="button" onclick={() => addOption(row)}>
								{m.fields_editor_option_add()}
							</Button>
						</div>
					{/if}
				</fieldset>
			{/if}
			{#if mounted}
				<div class="flex flex-wrap gap-1">
					<IconButton
						label={m.fields_editor_up({ position: index + 1 })}
						disabled={index === 0}
						onclick={() => moveField(index, -1)}
					>
						{#snippet icon()}↑{/snippet}
					</IconButton>
					<IconButton
						label={m.fields_editor_down({ position: index + 1 })}
						disabled={index === rows.length - 1}
						onclick={() => moveField(index, 1)}
					>
						{#snippet icon()}↓{/snippet}
					</IconButton>
					<Button
						type="button"
						color="danger"
						onclick={() => removeField(index)}
					>
						{m.fields_editor_remove({ position: index + 1 })}
					</Button>
				</div>
			{/if}
		</div>
	{:else}
		<p class="text-sm text-muted">{m.fields_editor_none()}</p>
	{/each}
	{#if mounted}
		<div>
			<Button type="button" onclick={addField}>{m.fields_editor_add()}</Button>
		</div>
	{/if}
</fieldset>
