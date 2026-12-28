<!--
	The plugin's section of the meeting type form: the default online meeting URL, whether a compile plans the next
	meeting, and who receives the calendar events (only while the calendar plugin runs). It sits inside the core form,
	so it has no form of its own and no named field, and registers its save with the form, which calls it after the
	type itself was saved. Needs JavaScript, and shows nothing without it.
-->
<script lang="ts">
	import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Checkbox,
		Combobox,
		type ComboboxOption,
		Field,
		Input,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";

	const { typeId, registerSave }: TypeFormSectionProps = $props();

	const actions = usePluginActions("builtin:meetings");
	type Stored = Awaited<ReturnType<typeof actions.typeSettings>>;

	let phase = $state<"loading" | "failed" | "ready" | undefined>();
	let outcome = $state<"saved" | "invalid-url" | "failed" | undefined>();
	let defaultUrl = $state("");
	let createAtCompile = $state(false);
	/** The calendar's settings; absent while the calendar plugin does not run. */
	let calendar = $state<Stored["calendar"]>();
	let groups = $state<ComboboxOption[]>([]);

	const optionOf = (name: string) => ({ value: name, label: name });

	onMount(async () => {
		phase = "loading";
		try {
			({ defaultUrl, createAtCompile, calendar } = await actions.typeSettings({
				typeId,
			}));
			groups = (calendar?.calendarGroups ?? []).map(optionOf);
			phase = "ready";
		} catch {
			phase = "failed";
		}
	});

	/** Saves the section; reports whether it was saved. Called by the form after the type was saved. */
	async function save(): Promise<boolean> {
		outcome = undefined;
		try {
			const { invalidUrl } = await actions.saveTypeSettings({
				typeId,
				defaultUrl,
				createAtCompile,
				...(calendar && {
					calendar: {
						pushToCalendars: calendar.pushToCalendars,
						calendarAudience: calendar.calendarAudience,
						calendarGroups: groups.map((group) => group.value),
						inviteExpected: calendar.inviteExpected,
					},
				}),
			});
			outcome = invalidUrl ? "invalid-url" : "saved";
		} catch {
			outcome = "failed";
		}
		return outcome === "saved";
	}

	// Registered only once the settings have loaded: saving earlier would overwrite them with blanks.
	$effect(() => (phase === "ready" ? registerSave(save) : undefined));
</script>

{#if phase !== undefined}
	<fieldset class="space-y-2">
		<legend class="font-medium">{m.title()}</legend>
		{#if phase === "failed"}
			<Alert kind="danger">{m.type_settings_load_failed()}</Alert>
		{:else if phase === "loading"}
			<P role="status">{m.type_settings_loading()}</P>
		{:else}
			<Field
				label={m.setting_default_url()}
				hint={m.default_url_hint()}
				error={outcome === "invalid-url" ? m.default_url_invalid() : undefined}
			>
				<Input type="url" bind:value={defaultUrl} />
			</Field>
			<div>
				<Checkbox bind:checked={createAtCompile}>
					{m.setting_create_at_compile()}
				</Checkbox>
			</div>
			{#if calendar}
				<div>
					<Checkbox bind:checked={calendar.pushToCalendars}>
						{m.setting_push_to_calendars()}
					</Checkbox>
				</div>
				{#if calendar.pushToCalendars}
					<Field label={m.setting_calendar_audience()}>
						<Select bind:value={calendar.calendarAudience}>
							<option value="readers">{m.audience_readers()}</option>
							<option value="groups">{m.audience_groups()}</option>
						</Select>
					</Field>
					{#if calendar.calendarAudience === "groups"}
						<Field
							label={m.setting_calendar_groups()}
							hint={m.calendar_groups_hint()}
						>
							<Combobox
								multiple
								allowNew
								maxlength={200}
								options={calendar.knownGroups.map(optionOf)}
								bind:selected={groups}
							/>
						</Field>
						{#if groups.length === 0}
							<P role="note">{m.calendar_groups_none()}</P>
						{/if}
					{/if}
				{/if}
				<div>
					<Checkbox bind:checked={calendar.inviteExpected}>
						{m.setting_invite_expected()}
					</Checkbox>
					<P class="text-sm text-muted">{m.invite_expected_hint()}</P>
				</div>
				<P class="text-sm text-muted">{m.calendar_changes_hint()}</P>
			{/if}
			{#if outcome === "saved"}
				<P role="status">{m.type_settings_saved()}</P>
			{:else if outcome === "invalid-url"}
				<Alert kind="danger">{m.type_settings_not_saved()}</Alert>
			{:else if outcome === "failed"}
				<Alert kind="danger">{m.type_settings_save_failed()}</Alert>
			{/if}
		{/if}
	</fieldset>
{/if}
