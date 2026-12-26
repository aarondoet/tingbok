<!--
	The plugin's section of the meeting type form: the reminders of the todos the type owns. Every setting is either
	the instance's, shown with its current value, or the type's own. It sits inside the core form, so it has no form of
	its own and no named field, and registers its save with the form, which calls it after the type itself was saved.
	Needs JavaScript, and shows nothing without it.
-->
<script lang="ts">
	import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Field, Input, P, Select } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";
	import { daysOf, intervalOf } from "./type-form.ts";

	const { typeId, registerSave }: TypeFormSectionProps = $props();

	const actions = usePluginActions("builtin:todos");
	type Stored = Awaited<ReturnType<typeof actions.typeSettings>>;
	type DaysField = "offsets" | "created" | "repeat";

	let mounted = $state(false);
	let loadFailed = $state(false);
	let outcome = $state<"saved" | "refused" | "failed" | undefined>();
	let invalid = $state<DaysField[]>([]);
	/** The instance's settings, once everything is loaded. */
	let instance = $state.raw<Stored["instance"] | undefined>();
	/** What keeps every reminder from being sent, whatever the settings say. */
	let off = $state<"people" | "mail" | undefined>();
	const form = $state({
		enabled: "instance" as "instance" | "on" | "off",
		offsets: "instance" as "instance" | "own",
		offsetsText: "",
		created: "instance" as "instance" | "own",
		createdText: "",
		repeat: "instance" as "instance" | "own" | "never",
		repeatText: "",
	});

	const listOf = (days: readonly number[]) => days.join(", ");
	const shown = (days: readonly number[]) =>
		days.length === 0 ? m.type_days_none() : listOf(days);

	function show(own: Stored["own"]) {
		if (own.enabled !== undefined) form.enabled = own.enabled ? "on" : "off";
		if (own.offsetsDays !== undefined) {
			form.offsets = "own";
			form.offsetsText = listOf(own.offsetsDays);
		}
		if (own.afterCreatedDays !== undefined) {
			form.created = "own";
			form.createdText = listOf(own.afterCreatedDays);
		}
		if (own.overdueRepeatDays === null) form.repeat = "never";
		else if (own.overdueRepeatDays !== undefined) {
			form.repeat = "own";
			form.repeatText = String(own.overdueRepeatDays);
		}
	}

	onMount(async () => {
		mounted = true;
		try {
			const [stored, status] = await Promise.all([
				actions.typeSettings({ typeId }),
				actions.status({}),
			]);
			show(stored.own);
			off = !status.people ? "people" : !status.mail ? "mail" : undefined;
			instance = stored.instance;
		} catch {
			loadFailed = true;
		}
	});

	/** Saves the section; reports whether it was saved. Called by the form after the type was saved. */
	async function save(): Promise<boolean> {
		outcome = undefined;
		const offsetsDays =
			form.offsets === "own" ? daysOf(form.offsetsText) : undefined;
		const afterCreatedDays =
			form.created === "own" ? daysOf(form.createdText) : undefined;
		const repeatDays =
			form.repeat === "own" ? intervalOf(form.repeatText) : undefined;
		invalid = [
			...(form.offsets === "own" && !offsetsDays ? ["offsets" as const] : []),
			...(form.created === "own" && !afterCreatedDays
				? ["created" as const]
				: []),
			...(form.repeat === "own" && !repeatDays ? ["repeat" as const] : []),
		];
		if (invalid.length > 0) {
			outcome = "refused";
			return false;
		}
		try {
			await actions.saveTypeSettings({
				typeId,
				own: {
					enabled:
						form.enabled === "instance" ? undefined : form.enabled === "on",
					offsetsDays,
					afterCreatedDays,
					overdueRepeatDays: form.repeat === "never" ? null : repeatDays,
				},
			});
			outcome = "saved";
		} catch {
			outcome = "failed";
		}
		return outcome === "saved";
	}

	// Registered only once the settings have loaded: saving earlier would overwrite them with blanks.
	$effect(() => (instance === undefined ? undefined : registerSave(save)));

	const errorOf = (field: DaysField, text: () => string) =>
		invalid.includes(field) ? text() : undefined;
</script>

{#if mounted}
	<fieldset class="space-y-2">
		<legend class="font-medium">{m.type_settings_title()}</legend>
		{#if loadFailed}
			<Alert kind="danger">{m.type_settings_load_failed()}</Alert>
		{:else if instance === undefined}
			<P role="status">{m.type_settings_loading()}</P>
		{:else}
			{#if off === "people"}
				<Alert kind="warning">{m.assignees_off()}</Alert>
			{:else if off === "mail"}
				<Alert kind="warning">{m.reminders_no_mail()}</Alert>
			{/if}
			<Field label={m.setting_reminders_enabled()}>
				<Select bind:value={form.enabled}>
					<option value="instance">
						{m.type_instance({
							value: instance.enabled ? m.type_on() : m.type_off(),
						})}
					</option>
					<option value="on">{m.type_on()}</option>
					<option value="off">{m.type_off()}</option>
				</Select>
			</Field>
			<Field label={m.setting_offsets_days()}>
				<Select bind:value={form.offsets}>
					<option value="instance">
						{m.type_instance({ value: shown(instance.offsetsDays) })}
					</option>
					<option value="own">{m.type_own_days()}</option>
				</Select>
			</Field>
			{#if form.offsets === "own"}
				<Field
					label={m.type_offsets_own()}
					hint={m.type_days_hint()}
					error={errorOf("offsets", m.type_days_invalid)}
				>
					<Input bind:value={form.offsetsText} maxlength={100} />
				</Field>
			{/if}
			<Field label={m.setting_after_created_days()}>
				<Select bind:value={form.created}>
					<option value="instance">
						{m.type_instance({ value: shown(instance.afterCreatedDays) })}
					</option>
					<option value="own">{m.type_own_days()}</option>
				</Select>
			</Field>
			{#if form.created === "own"}
				<Field
					label={m.type_created_own()}
					hint={m.type_days_hint()}
					error={errorOf("created", m.type_days_invalid)}
				>
					<Input bind:value={form.createdText} maxlength={100} />
				</Field>
			{/if}
			<Field label={m.setting_overdue_repeat()}>
				<Select bind:value={form.repeat}>
					<option value="instance">
						{m.type_instance({
							value:
								instance.overdueRepeatDays === null
									? m.type_never()
									: String(instance.overdueRepeatDays),
						})}
					</option>
					<option value="own">{m.type_own_number()}</option>
					<option value="never">{m.type_never()}</option>
				</Select>
			</Field>
			{#if form.repeat === "own"}
				<Field
					label={m.type_repeat_own()}
					error={errorOf("repeat", m.type_repeat_invalid)}
				>
					<Input
						bind:value={form.repeatText}
						inputmode="numeric"
						maxlength={6}
						class="w-20"
					/>
				</Field>
			{/if}
			{#if outcome === "saved"}
				<P role="status">{m.type_settings_saved()}</P>
			{:else if outcome === "refused"}
				<Alert kind="danger">{m.type_settings_not_saved()}</Alert>
			{:else if outcome === "failed"}
				<Alert kind="danger">{m.type_settings_save_failed()}</Alert>
			{/if}
		{/if}
	</fieldset>
{/if}
