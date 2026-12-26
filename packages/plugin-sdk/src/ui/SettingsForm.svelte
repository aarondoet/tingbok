<!--
	The form of one settings scope, rendered from the field tree of its Valibot schema (ADR 0037).
	Secret fields start empty: a blank one keeps the stored value, Clear removes it after a
	confirmation. `onsave` receives a patch for `applyPatch`: `undefined` leaves a field alone, `null`
	clears it.
-->
<script lang="ts">
	import { untrack, type Snippet } from "svelte";
	import formAddEntry from "virtual:i18n/m/ui_settings_form_add_entry";
	import formChoose from "virtual:i18n/m/ui_settings_form_choose";
	import formClear from "virtual:i18n/m/ui_settings_form_clear";
	import formClearConfirm from "virtual:i18n/m/ui_settings_form_clear_confirm";
	import formClearConsequence from "virtual:i18n/m/ui_settings_form_clear_consequence";
	import formClearTitle from "virtual:i18n/m/ui_settings_form_clear_title";
	import formEntryTitle from "virtual:i18n/m/ui_settings_form_entry_title";
	import formInherit from "virtual:i18n/m/ui_settings_form_inherit";
	import formInvalid from "virtual:i18n/m/ui_settings_form_invalid";
	import formNumberOff from "virtual:i18n/m/ui_settings_form_number_off";
	import formOff from "virtual:i18n/m/ui_settings_form_off";
	import formOn from "virtual:i18n/m/ui_settings_form_on";
	import formOwnValue from "virtual:i18n/m/ui_settings_form_own_value";
	import formRemoveEntry from "virtual:i18n/m/ui_settings_form_remove_entry";
	import formSave from "virtual:i18n/m/ui_settings_form_save";
	import formSecretClearing from "virtual:i18n/m/ui_settings_form_secret_clearing";
	import formSecretEmpty from "virtual:i18n/m/ui_settings_form_secret_empty";
	import formSecretStored from "virtual:i18n/m/ui_settings_form_secret_stored";
	import Button from "./Button.svelte";
	import Checkbox from "./Checkbox.svelte";
	import ConfirmDialog from "./ConfirmDialog.svelte";
	import Field from "./Field.svelte";
	import Input from "./Input.svelte";
	import Radio from "./Radio.svelte";
	import Select from "./Select.svelte";
	import Textarea from "./Textarea.svelte";
	import Toggle from "./Toggle.svelte";
	import type { SettingWidgetProps } from "../plugin/context.ts";
	import {
		OFF,
		type Field as FieldDef,
		type SettingsIssue,
		type Values,
	} from "../runtime/settings-schema.ts";

	type Props = {
		fields: readonly FieldDef[];
		/** The values a browser may see (`view().values`). */
		values: Values;
		/** The secret fields that hold a value (`view().secrets`). */
		secrets: readonly string[];
		/** Resolves the i18n keys of titles and descriptions to text, from the plugin's messages. */
		text?: (key: string) => string;
		/** Problems the server reported for the last save. */
		issues?: readonly SettingsIssue[];
		/** The custom widgets the host can render (`widget` names of text fields), with `widget` to render one. */
		widgets?: readonly string[];
		widget?: Snippet<[string, SettingWidgetProps]>;
		/** Receives the patch on save (not used when `embedded`). */
		onsave?: (patch: Values) => void | Promise<void>;
		/** Receives a copy of the whole draft after every change, before it is saved (for a form that embeds this one). */
		onchange?: (draft: Values) => void;
		/**
		 * Renders the fields without a form element or a save button, for a form that embeds this one (a form may not nest
		 * another). Its changes reach the host through `onchange`.
		 */
		embedded?: boolean;
	};
	const {
		fields,
		values,
		secrets,
		text = (key: string) => key,
		issues = [],
		widgets = [],
		widget,
		onsave,
		onchange,
		embedded = false,
	}: Props = $props();

	type Container = Values;
	type Pending = { field: FieldDef; container: Container };

	// The form starts from the values it was given; later changes come in through the caller's props.
	const draft: Container = $state(
		untrack(() => {
			const copy = structuredClone(values);
			ensure(fields, copy);
			return copy;
		}),
	);
	let cleared = $state<string[]>([]);
	let pending = $state<Pending | undefined>(undefined);

	function ensure(defs: readonly FieldDef[], target: Container): void {
		for (const field of defs) {
			if (field.kind === "group") {
				if (!isObject(target[field.key])) target[field.key] = {};
				ensure(field.fields, target[field.key] as Container);
			} else if (field.kind === "list") {
				if (!Array.isArray(target[field.key]) && !field.inherit)
					target[field.key] = [];
			} else if (field.kind === "number") {
				// The draft tells "off" from blank, which a number input reports as `null`.
				if (field.nullable && target[field.key] === null)
					target[field.key] = OFF;
			} else if (field.kind === "rows") {
				if (!Array.isArray(target[field.key])) target[field.key] = [];
				for (const row of target[field.key] as Container[])
					ensure(field.fields, row);
			}
		}
	}

	function emptyOf(defs: readonly FieldDef[]): Container {
		const out: Container = {};
		ensure(defs, out);
		return out;
	}

	function isObject(value: unknown): value is Container {
		return value !== null && typeof value === "object" && !Array.isArray(value);
	}

	const blank = (value: unknown) =>
		value === undefined || value === null || value === "";

	/** The patch for `applyPatch`, read from the draft. */
	function patchOf(defs: readonly FieldDef[], source: Container): Container {
		const patch: Container = {};
		for (const field of defs) {
			const value = source[field.key];
			if (field.secret) {
				if (cleared.includes(field.path)) patch[field.key] = null;
				else if (typeof value === "string" && value !== "")
					patch[field.key] = value;
				continue;
			}
			switch (field.kind) {
				// Groups, lists and rows exist in the draft: `ensure` created them.
				case "group":
					patch[field.key] = patchOf(field.fields, value as Container);
					break;
				case "rows":
					patch[field.key] = (value as Container[]).map((row) =>
						patchOf(field.fields, row),
					);
					break;
				case "list":
					// An inherited list is unset in the draft.
					patch[field.key] = Array.isArray(value)
						? value.filter((item) => !blank(item))
						: null;
					break;
				case "boolean":
					patch[field.key] =
						field.inherit && typeof value !== "boolean" ? null : value === true;
					break;
				case "text":
					patch[field.key] = blank(value)
						? field.optional
							? null
							: ""
						: String(value);
					break;
				case "number":
					patch[field.key] = blank(value)
						? null
						: value === OFF
							? OFF
							: Number(value);
					break;
				case "choice":
					patch[field.key] = blank(value) ? null : String(value);
					break;
			}
		}
		return patch;
	}

	function labelOf(field: FieldDef): string {
		return field.title === undefined ? field.key : text(field.title);
	}

	function hintOf(field: FieldDef): string | undefined {
		return field.description === undefined
			? undefined
			: text(field.description);
	}

	function errorOf(field: FieldDef): string | undefined {
		return issues.some((issue) => issue.path === field.path)
			? formInvalid()
			: undefined;
	}

	// Reports every change of the draft: the copy is taken first, so the callback sees the values as they are now.
	$effect(() => {
		const copy = $state.snapshot(draft);
		untrack(() => onchange?.(copy));
	});

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		await onsave?.(patchOf(fields, draft));
	}

	function confirmClear(target: Pending) {
		cleared = [...cleared, target.field.path];
		target.container[target.field.key] = undefined;
		pending = undefined;
	}
</script>

{#snippet control(field: FieldDef, container: Container)}
	{#if field.kind === "text" && field.secret}
		<Field label={labelOf(field)} hint={hintOf(field)} error={errorOf(field)}>
			<Input
				type="password"
				autocomplete="new-password"
				bind:value={container[field.key]}
				oninput={() =>
					(cleared = cleared.filter((path) => path !== field.path))}
			/>
		</Field>
		<p class="text-sm">
			{cleared.includes(field.path)
				? formSecretClearing()
				: secrets.includes(field.path)
					? formSecretStored()
					: formSecretEmpty()}
		</p>
		{#if field.optional && secrets.includes(field.path) && !cleared.includes(field.path)}
			<Button type="button" onclick={() => (pending = { field, container })}>
				{formClear()}
			</Button>
		{/if}
	{:else if field.kind === "text" && field.widget !== undefined && widget && widgets.includes(field.widget)}
		{@render widget(field.widget, {
			value:
				typeof container[field.key] === "string"
					? (container[field.key] as string)
					: "",
			label: labelOf(field),
			hint: hintOf(field),
			error: errorOf(field),
			onchange: (next) => (container[field.key] = next),
		})}
	{:else if field.kind === "text"}
		<Field label={labelOf(field)} hint={hintOf(field)} error={errorOf(field)}>
			{#if field.widget === "textarea"}
				<Textarea
					value={typeof container[field.key] === "string"
						? (container[field.key] as string)
						: ""}
					oninput={(event) =>
						(container[field.key] = event.currentTarget.value)}
				/>
			{:else}
				<Input
					type={field.widget === "time" ? "time" : field.format}
					minlength={field.minLength}
					maxlength={field.maxLength}
					bind:value={container[field.key]}
				/>
			{/if}
		</Field>
	{:else if field.kind === "number"}
		<div class="grid gap-1">
			{#if container[field.key] !== OFF}
				<Field
					label={labelOf(field)}
					hint={hintOf(field)}
					error={errorOf(field)}
				>
					<Input
						type="number"
						step={field.integer ? 1 : "any"}
						min={field.min}
						max={field.max}
						bind:value={container[field.key]}
					/>
				</Field>
			{/if}
			{#if field.nullable}
				<Checkbox
					checked={container[field.key] === OFF}
					onchange={(event) =>
						(container[field.key] = event.currentTarget.checked
							? OFF
							: undefined)}
				>
					{formNumberOff({ label: labelOf(field) })}
				</Checkbox>
			{/if}
		</div>
	{:else if field.kind === "boolean" && field.inherit}
		<Field label={labelOf(field)} hint={hintOf(field)} error={errorOf(field)}>
			<Select
				value={typeof container[field.key] === "boolean"
					? String(container[field.key])
					: ""}
				onchange={(event) => {
					const chosen = event.currentTarget.value;
					container[field.key] = chosen === "" ? undefined : chosen === "true";
				}}
			>
				<option value="">{formInherit()}</option>
				<option value="true">{formOn()}</option>
				<option value="false">{formOff()}</option>
			</Select>
		</Field>
	{:else if field.kind === "boolean"}
		{#if field.widget === "checkbox"}
			<Checkbox
				checked={container[field.key] === true}
				onchange={(event) =>
					(container[field.key] = event.currentTarget.checked)}
			>
				{labelOf(field)}
			</Checkbox>
		{:else}
			<Toggle
				checked={container[field.key] === true}
				onchange={(event) =>
					(container[field.key] = event.currentTarget.checked)}
			>
				{labelOf(field)}
			</Toggle>
		{/if}
	{:else if field.kind === "choice"}
		{#if field.widget === "radio"}
			<Field
				label={labelOf(field)}
				hint={hintOf(field)}
				error={errorOf(field)}
				group
			>
				{#each field.options as option (option)}
					<Radio
						name={field.path}
						value={option}
						group={container[field.key] as string | undefined}
						onchange={() => (container[field.key] = option)}
					>
						{option}
					</Radio>
				{/each}
			</Field>
		{:else}
			<Field label={labelOf(field)} hint={hintOf(field)} error={errorOf(field)}>
				<Select
					value={(container[field.key] as string | undefined) ?? ""}
					onchange={(event) =>
						(container[field.key] = event.currentTarget.value)}
				>
					<option value="">{formChoose()}</option>
					{#each field.options as option (option)}
						<option>{String(option)}</option>
					{/each}
				</Select>
			</Field>
		{/if}
	{:else if field.kind === "group"}
		<fieldset class="grid gap-2">
			<legend class="text-sm font-medium">{labelOf(field)}</legend>
			{#each field.fields as child (child.key)}
				{@render control(child, container[field.key] as Container)}
			{/each}
		</fieldset>
	{:else if field.kind === "list"}
		<fieldset class="grid gap-2">
			<legend class="text-sm font-medium">{labelOf(field)}</legend>
			{#if field.inherit}
				<Checkbox
					checked={Array.isArray(container[field.key])}
					onchange={(event) =>
						(container[field.key] = event.currentTarget.checked
							? []
							: undefined)}
				>
					{formOwnValue({ label: labelOf(field) })}
				</Checkbox>
			{/if}
			{#each Array.from(((container[field.key] ?? []) as unknown[]).keys()) as index (index)}
				<div class="flex items-end gap-2">
					<Field label={labelOf(field)}>
						<Input
							type={field.item === "number" ? "number" : "text"}
							bind:value={(container[field.key] as unknown[])[index]}
						/>
					</Field>
					<Button
						type="button"
						onclick={() => (container[field.key] as unknown[]).splice(index, 1)}
					>
						{formRemoveEntry({ number: index + 1 })}
					</Button>
				</div>
			{/each}
			{#if Array.isArray(container[field.key])}
				<div>
					<Button
						type="button"
						onclick={() =>
							(container[field.key] as unknown[]).push(
								field.item === "number" ? null : "",
							)}
					>
						{formAddEntry()}
					</Button>
				</div>
			{/if}
		</fieldset>
	{:else}
		<!-- `custom` settings are never rendered, so what is left is a list of rows. -->
		{const rows = $derived(field as Extract<FieldDef, { kind: "rows" }>)}
		<div class="grid gap-3">
			{#each container[field.key] as Container[] as row, index (index)}
				<fieldset class="grid gap-2 rounded border p-2">
					<legend class="text-sm font-medium">
						{formEntryTitle({ number: index + 1 })}
					</legend>
					{#each rows.fields as child (child.key)}
						{@render control(child, row)}
					{/each}
					<div>
						<Button
							type="button"
							onclick={() =>
								(container[field.key] as Container[]).splice(index, 1)}
						>
							{formRemoveEntry({ number: index + 1 })}
						</Button>
					</div>
				</fieldset>
			{/each}
			<div>
				<Button
					type="button"
					onclick={() =>
						(container[field.key] as Container[]).push(emptyOf(rows.fields))}
				>
					{formAddEntry()}
				</Button>
			</div>
		</div>
	{/if}
{/snippet}

{#snippet body()}
	<!-- A custom setting is edited in the plugin's own panel. -->
	{#each fields.filter((field) => field.kind !== "custom") as field (field.key)}
		{@render control(field, draft)}
	{/each}
{/snippet}

{#if embedded}
	<div class="grid max-w-prose gap-3">
		{@render body()}
	</div>
{:else}
	<form class="grid max-w-prose gap-3" onsubmit={submit}>
		{@render body()}
		<div>
			<Button type="submit">{formSave()}</Button>
		</div>
	</form>
{/if}

{#if pending}
	{const dialog = $derived(pending)}
	<ConfirmDialog
		title={formClearTitle({ label: labelOf(dialog.field) })}
		confirmLabel={formClearConfirm()}
		danger
		onconfirm={() => confirmClear(dialog)}
		onabort={() => (pending = undefined)}
	>
		{formClearConsequence()}
	</ConfirmDialog>
{/if}
