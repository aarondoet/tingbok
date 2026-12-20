<!--
	A meeting type's settings: name, short name, anonymous reading, the search-engine setting (with
	what "like the instance" resolves to), the repeat, the usual start and length, the agenda before
	and after the protocol's own, and the declared fields. Administrators also replace the access
	lists and delete the type. The settings form is a remote form, so it posts without JavaScript;
	the editors' buttons need JavaScript.
-->
<script lang="ts">
	import {
		A,
		Button,
		Checkbox,
		Combobox,
		ConfirmDialog,
		Code,
		Field,
		Form,
		Heading,
		Input,
		P,
		Radio,
		Select,
		TimePicker,
	} from "@tingbok/plugin-sdk/ui";
	import HelpLink from "#lib/docs/HelpLink.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import { resolve } from "$app/paths";
	import { namerOf } from "#lib/remote/field-names.ts";
	import AgendaEditor from "#lib/components/AgendaEditor.svelte";
	import FieldsEditor from "#lib/components/FieldsEditor.svelte";
	import RecurrenceBuilder from "#lib/components/RecurrenceBuilder.svelte";
	import RulesEditor from "#lib/components/RulesEditor.svelte";
	import Slot from "#lib/plugin-runtime/client/Slot.svelte";
	import { createSectionSaves } from "#lib/meeting-types/section-saves.ts";
	import {
		remove,
		saveAccessLists,
		saveRules,
		saveSettings,
	} from "#lib/remote/meeting-types.remote.ts";
	import { MeetingTypeRef } from "#lib/remote/meeting-types.schema.ts";
	import {
		ACCESS_LEVELS,
		type AccessLevelName,
		INDEXING_VALUES,
	} from "#lib/meeting-types/values.ts";
	import { FIELD_KINDS } from "#lib/syntax/frontmatter.ts";
	import { Temporal } from "#lib/time/temporal.ts";
	import type { CoreActionId } from "#lib/rules/catalogue.ts";
	import type { PluginRuleActionView } from "#lib/server/rules/actions-view.ts";
	import { TRIGGER_KINDS, type TriggerKind } from "#lib/rules/values.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	const { fields } = saveSettings;
	const rulesFields = saveRules.fields;
	const namedRules = namerOf("id", rulesFields.id);
	const accessFields = saveAccessLists.fields;
	// Every input of a remote form is named as the form names its fields (with the form's id).
	const named = namerOf("name", fields.name);
	const namedAccess = namerOf("id", accessFields.id);
	const messages = (issues: { message: string }[] | undefined) =>
		issues?.map((issue) => issue.message);

	// The plugin sections save their own parts with the type's Save button, after the type (see `saveType`).
	const sections = createSectionSaves();

	// svelte-ignore state_referenced_locally
	let anonymousRead = $state(data.settings.anonymousRead);
	// svelte-ignore state_referenced_locally
	let indexing = $state(data.settings.indexing);
	// The recurrence builder edits this form; the repeat switch sends whether it is on.
	// svelte-ignore state_referenced_locally
	let recurrenceForm = $state(data.recurrence.form);
	// svelte-ignore state_referenced_locally
	let repeats = $state(data.recurrence.enabled);

	// The access lists as the combobox shows them: each chosen group is an option.
	// The groups as the combobox suggests them, read once from the loaded page.
	// svelte-ignore state_referenced_locally
	const groupOptions = data.groups.map((group) => ({
		value: group.name,
		label: group.name,
	}));
	// svelte-ignore state_referenced_locally
	let chosen = $state({
		public: data.access.public.map((name) => ({ value: name, label: name })),
		internal: data.access.internal.map((name) => ({
			value: name,
			label: name,
		})),
		editorial: data.access.editorial.map((name) => ({
			value: name,
			label: name,
		})),
		manage: data.access.manage.map((name) => ({ value: name, label: name })),
	});

	// The groups in the lists that no sign-in has sent yet (or that the instance does not know).
	const seen = $derived(
		new Set(
			data.groups.filter((group) => group.seen).map((group) => group.name),
		),
	);
	const unseen = $derived(
		[
			...new Set(
				ACCESS_LEVELS.flatMap((level) =>
					chosen[level].map((option) => option.value),
				),
			),
		].filter((name) => !seen.has(name)),
	);

	const accessLabel: Record<AccessLevelName, () => string> = {
		public: m.meeting_type_access_public,
		internal: m.meeting_type_access_internal,
		editorial: m.meeting_type_access_editorial,
		manage: m.meeting_type_access_manage,
	};
	const indexingLabel = {
		inherit: m.meeting_type_indexing_inherit,
		index: m.meeting_type_indexing_index,
		noindex: m.meeting_type_indexing_noindex,
	} as const;
	const kindLabel = {
		text: m.field_kind_text,
		longtext: m.field_kind_longtext,
		number: m.field_kind_number,
		bool: m.field_kind_bool,
		date: m.field_kind_date,
		datetime: m.field_kind_datetime,
		person: m.field_kind_person,
		persons: m.field_kind_persons,
		enum: m.field_kind_enum,
	} as const;
	const triggerLabel: Record<TriggerKind, () => string> = {
		"before-start": m.meeting_type_rule_trigger_before_start,
		"after-start": m.meeting_type_rule_trigger_after_start,
		"after-publish": m.meeting_type_rule_trigger_after_publish,
		"on-create": m.meeting_type_rule_trigger_on_create,
		"after-lock": m.meeting_type_rule_trigger_after_lock,
	};
	const actionLabel: Record<CoreActionId, () => string> = {
		"core/lock-agenda": m.meeting_type_rule_action_core_lock_agenda,
	};
	const ruleKinds = TRIGGER_KINDS.map((kind) => ({
		value: kind,
		label: triggerLabel[kind](),
	}));
	// Core actions are named here; a plugin action is named by its plugin, in the language of the request.
	const ruleActions = data.ruleActions.map((view) => ({
		value: view.id,
		label:
			view.plugin === undefined
				? actionLabel[view.id as CoreActionId]()
				: view.label,
	}));
	const pluginActions: Record<string, PluginRuleActionView> =
		Object.fromEntries(
			data.ruleActions
				.filter(
					(view): view is PluginRuleActionView => view.plugin !== undefined,
				)
				.map((view) => [view.id, view]),
		);
	const kinds = FIELD_KINDS.map((kind) => ({
		value: kind,
		label: kindLabel[kind](),
	}));

	const startTime = $derived(
		data.settings.defaultStartTime
			? Temporal.PlainTime.from(data.settings.defaultStartTime)
			: undefined,
	);
</script>

<div class="flex flex-col gap-3">
	<div>
		<A standalone href={resolve("/(app)/meeting-types")}>
			{m.meeting_type_back()}
		</A>
	</div>
	<div class="flex flex-wrap items-center justify-between gap-x-3">
		<Heading level={1}>{data.name}</Heading>
		<HelpLink topic="meetingTypes" subject={data.name} />
	</div>
	<P>
		<span>{m.meeting_type_short_name()}</span>: <Code>{data.shortName}</Code>
	</P>

	<noscript>
		<P role="note">{m.meeting_type_noscript()}</P>
	</noscript>

	{#if saveSettings.result?.saved}
		<P role="status">{m.meeting_type_saved()}</P>
	{/if}

	<form
		{...saveSettings.enhance(async (form) => {
			await sections.saveType(() => form.submit());
		})}
		class="grid max-w-prose gap-2"
		novalidate
	>
		<input {...fields.id.as("hidden", data.id)} />
		<Heading level={2}>{m.meeting_type_settings_heading()}</Heading>

		<Field
			label={m.meeting_type_name()}
			error={messages(fields.name.issues())}
			required
		>
			<Input {...fields.name.as("text", data.settings.name)} />
		</Field>
		<Field
			label={m.meeting_type_short_name()}
			hint={m.meeting_type_short_name_hint()}
			error={messages(fields.shortName.issues())}
			required
		>
			<Input {...fields.shortName.as("text", data.settings.shortName)} />
		</Field>

		<Checkbox
			name={named("anonymousRead")}
			value="on"
			bind:checked={anonymousRead}
		>
			{m.meeting_type_anonymous_read()}
		</Checkbox>
		<P class="text-sm text-muted">{m.meeting_type_anonymous_read_hint()}</P>

		<Field
			label={m.meeting_type_indexing()}
			group
			error={messages(fields.indexing.issues())}
		>
			{#each INDEXING_VALUES as value (value)}
				<Radio name={named("indexing")} {value} bind:group={indexing}>
					{indexingLabel[value]()}
				</Radio>
			{/each}
		</Field>
		<P class="text-sm text-muted">
			{m.meeting_type_indexing_resolved({
				value:
					data.instanceIndexing === "index"
						? m.meeting_type_indexing_index()
						: m.meeting_type_indexing_noindex(),
			})}
		</P>

		<Field
			label={m.meeting_type_repeats()}
			group
			error={messages(fields.recurrence.issues())}
		>
			<Checkbox
				name={named("recurrence.enabled")}
				value="on"
				bind:checked={repeats}
			>
				{m.meeting_type_repeats_label()}
			</Checkbox>
		</Field>
		{#if data.recurrence.notEditable}
			<P role="note">{m.meeting_type_recurrence_not_editable()}</P>
		{/if}
		<div hidden={!repeats}>
			<RecurrenceBuilder
				bind:form={recurrenceForm}
				name="recurrence"
				{named}
				today={data.today}
			/>
		</div>

		<Field
			label={m.meeting_type_default_start()}
			hint={m.meeting_type_default_start_hint()}
			error={messages(fields.defaultStartTime.issues())}
		>
			<TimePicker name={named("defaultStartTime")} value={startTime} />
		</Field>
		<Field
			label={m.meeting_type_default_duration()}
			hint={m.meeting_type_default_duration_hint()}
			error={messages(fields.defaultDuration.issues())}
		>
			<Input
				name={named("defaultDuration")}
				inputmode="numeric"
				value={data.settings.defaultDuration}
				placeholder="90"
			/>
		</Field>

		<AgendaEditor
			name="agendaStart"
			{named}
			legend={m.meeting_type_agenda_start()}
			items={data.settings.agendaStart}
			error={messages(fields.agendaStart.issues())}
		/>
		<AgendaEditor
			name="agendaEnd"
			{named}
			legend={m.meeting_type_agenda_end()}
			items={data.settings.agendaEnd}
			error={messages(fields.agendaEnd.issues())}
		/>

		<FieldsEditor
			name="fields"
			{named}
			legend={m.meeting_type_fields()}
			fields={data.settings.fields}
			languages={data.languages}
			{kinds}
			error={messages(fields.fields.issues())}
		/>

		<Field
			label={m.meeting_type_template()}
			hint={m.meeting_type_template_hint()}
			error={messages(fields.templateId.issues())}
		>
			<Select name={named("templateId")} value={data.settings.templateId}>
				<option value="">{m.meeting_type_template_default()}</option>
				{#each data.templates as template, index (index)}
					<option {...{ value: template.id }}>{template.name}</option>
				{/each}
			</Select>
		</Field>

		<Slot
			name="type.form.section"
			props={{ typeId: data.id, registerSave: sections.register }}
		/>

		<div>
			<Button>{m.meeting_type_save()}</Button>
		</div>
	</form>

	<section class="grid max-w-prose gap-2" aria-labelledby="rules-heading">
		<Heading level={2} id="rules-heading">
			{m.meeting_type_rules_heading()}
		</Heading>
		<P class="text-sm text-muted">{m.meeting_type_rules_hint()}</P>
		{#if saveRules.result?.saved}
			<P role="status">{m.meeting_type_rules_saved()}</P>
		{/if}
		<form {...saveRules} class="grid gap-2" novalidate>
			<input {...rulesFields.id.as("hidden", data.id)} />
			<RulesEditor
				name="rules"
				named={namedRules}
				legend={m.meeting_type_rules_legend()}
				rows={data.rules}
				kinds={ruleKinds}
				actions={ruleActions}
				{pluginActions}
				protocols={data.protocols}
				error={messages(rulesFields.rules.issues())}
				rowErrors={(index, field) =>
					messages(
						rulesFields
							.allIssues()
							?.filter(
								(issue) =>
									issue.path[0] === "rules" &&
									String(issue.path[1]) === String(index) &&
									issue.path[2] === field,
							),
					)}
			/>
			<div>
				<Button>{m.meeting_type_rules_save()}</Button>
			</div>
		</form>
	</section>

	{#if data.admin}
		<section class="grid max-w-prose gap-2" aria-labelledby="access-heading">
			<Heading level={2} id="access-heading">
				{m.meeting_type_access_heading()}
			</Heading>
			<P class="text-sm text-muted">{m.meeting_type_access_hint()}</P>
			{#if saveAccessLists.result?.saved}
				<P role="status">{m.meeting_type_access_saved()}</P>
			{/if}
			{#if unseen.length > 0}
				<P role="note">
					{m.meeting_type_access_unseen({ names: unseen.join(", ") })}
				</P>
			{/if}
			<form {...saveAccessLists} class="grid gap-2" novalidate>
				<input {...accessFields.id.as("hidden", data.id)} />
				{#each messages(accessFields.access.issues()) ?? [] as message, index (index)}
					<P role="alert">{message}</P>
				{/each}
				{#each ACCESS_LEVELS as level (level)}
					<Field label={accessLabel[level]()}>
						<Combobox
							name={namedAccess(`access.${level}[]`)}
							multiple
							allowNew
							options={groupOptions}
							bind:selected={chosen[level]}
						/>
					</Field>
				{/each}
				<div>
					<Button>{m.meeting_type_access_save()}</Button>
				</div>
			</form>
		</section>

		<section class="grid max-w-prose gap-2" aria-labelledby="delete-heading">
			<Heading level={2} id="delete-heading">
				{m.meeting_type_delete_heading()}
			</Heading>
			{#if data.hasProtocols}
				<P>{m.meeting_type_delete_blocked()}</P>
			{:else}
				<Form form={remove.preflight(MeetingTypeRef)}>
					{#snippet confirmation({ confirm, abort })}
						<ConfirmDialog
							title={m.meeting_type_delete_title({ name: data.name })}
							confirmLabel={m.meeting_type_delete_confirm()}
							confirmName={data.name}
							danger
							onconfirm={confirm}
							onabort={abort}
						>
							{m.meeting_type_delete_consequence()}
						</ConfirmDialog>
					{/snippet}
					<input {...remove.fields.id.as("hidden", data.id)} />
					<Button type="submit" color="danger">
						{m.meeting_type_delete()}
					</Button>
				</Form>
			{/if}
		</section>
	{/if}
</div>
