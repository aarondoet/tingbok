<!--
	The plugin's section of the meeting type form: who gets the published protocol by mail, whether the mails are only
	logged, and the subject and body in each language. It sits inside the core form, so it has no form of its own and
	no named field, and registers its save with the form, which calls it after the type itself was saved. Needs
	JavaScript, and shows nothing without it.
-->
<script lang="ts">
	import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Checkbox,
		Field,
		Input,
		P,
		Select,
		Textarea,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount, tick } from "svelte";
	import { m } from "./i18n.gen.js";
	import RecipientField, {
		type RecipientChoice,
	} from "./RecipientField.svelte";

	const { typeId, registerSave }: TypeFormSectionProps = $props();

	const actions = usePluginActions("builtin:mail");
	type Stored = Awaited<ReturnType<typeof actions.typeSettings>>;
	type Answer = Awaited<ReturnType<typeof actions.saveTypeSettings>>;

	/** What a template may use: `TemplateVariables` without the agenda, which only rule mails have. */
	const VARIABLES =
		"protocol.title, protocol.date, protocol.slug, protocol.id, type.name, access, recipient.address, recipient.locale";

	let phase = $state<"loading" | "failed" | "ready" | undefined>();
	let outcome = $state<"saved" | "refused" | "failed" | undefined>();
	let answer = $state.raw<Answer | undefined>();
	let section = $state<HTMLFieldSetElement>();
	let types = $state.raw<RecipientChoice[]>([]);
	/** The languages to write in: those of the instance, and any other with a template. */
	let languages = $state.raw<{ tag: string; name: string }[]>([]);
	const form = $state<Omit<Stored, "languages">>({
		recipients: [],
		dryRun: false,
		templates: {},
	});

	const isBlank = ({ subject, body }: { subject: string; body: string }) =>
		subject === "" && body === "";

	const warnings = {
		"unknown-handle": m.type_warning_unknown,
		archived: m.type_warning_archived,
		"people-unavailable": m.type_warning_people_off,
		"unknown-type": m.type_warning_unknown_type,
	};

	onMount(async () => {
		phase = "loading";
		try {
			const [{ languages: available, ...stored }, choices] = await Promise.all([
				actions.typeSettings({ typeId }),
				actions.recipientTypes({}),
			]);
			types = choices;
			languages = [
				...new Set([...available, ...Object.keys(stored.templates)]),
			].map((tag) => ({
				tag,
				name: new Intl.DisplayNames([tag], { type: "language" }).of(tag)!,
			}));
			const templates = Object.fromEntries(
				languages.map(({ tag }) => [
					tag,
					stored.templates[tag] ?? { subject: "", body: "" },
				]),
			);
			Object.assign(form, stored, { templates });
			phase = "ready";
		} catch {
			phase = "failed";
		}
	});

	/** Adds a line and moves the focus into it. */
	async function add() {
		form.recipients.push({ target: "", access: "public" });
		await tick();
		const inputs = section!.querySelectorAll<HTMLElement>(
			"[data-recipient] input",
		);
		inputs[inputs.length - 1]!.focus();
	}

	/** Removes a line. Its button had the focus, which goes to the one that adds a line. */
	async function remove(index: number) {
		form.recipients.splice(index, 1);
		// The marks name places in the list that was sent.
		answer = undefined;
		await tick();
		section!.querySelector<HTMLElement>("[data-add-recipient]")!.focus();
	}

	/** Saves the section; reports whether it was saved. Called by the form after the type was saved. */
	async function save(): Promise<boolean> {
		outcome = undefined;
		answer = undefined;
		// An empty line is no recipient.
		form.recipients = form.recipients.filter(
			({ target }) => target.trim() !== "",
		);
		try {
			const { templates, ...rest } = $state.snapshot(form);
			answer = await actions.saveTypeSettings({
				typeId,
				...rest,
				templates: Object.fromEntries(
					Object.entries(templates).filter(([, own]) => !isBlank(own)),
				),
			});
			outcome =
				answer.invalid.length > 0 ||
				answer.noTemplate ||
				answer.broken.length > 0
					? "refused"
					: "saved";
		} catch {
			outcome = "failed";
		}
		return outcome === "saved";
	}

	/** The error at a text of a template that cannot be rendered. */
	function errorOf(language: string, field: "subject" | "body") {
		const found = answer?.broken.find(
			(entry) => entry.language === language && entry.field === field,
		);
		return found && m.type_template_broken({ message: found.message });
	}

	// Registered only once the settings have loaded: saving earlier would overwrite them with blanks.
	$effect(() => (phase === "ready" ? registerSave(save) : undefined));
</script>

{#if phase !== undefined}
	<fieldset class="space-y-2" bind:this={section}>
		<legend class="font-medium">{m.title()}</legend>
		{#if phase === "failed"}
			<Alert kind="danger">{m.type_settings_load_failed()}</Alert>
		{:else if phase === "loading"}
			<P role="status">{m.type_settings_loading()}</P>
		{:else}
			<P class="text-sm text-muted">{m.type_recipients_hint()}</P>
			{#each form.recipients as recipient, index (index)}
				{const number = $derived(index + 1)}
				<div class="flex flex-wrap items-start gap-2" data-recipient>
					<RecipientField
						value={recipient.target}
						{types}
						label={m.type_recipient({ number })}
						kindLabel={m.type_recipient_kind({ number })}
						error={answer?.invalid.includes(index)
							? m.type_recipient_invalid()
							: undefined}
						onchange={(target) => (recipient.target = target)}
					/>
					<Field label={m.type_recipient_access({ number })}>
						<Select bind:value={recipient.access}>
							<option value="public">{m.access_public()}</option>
							<option value="internal">{m.access_internal()}</option>
						</Select>
					</Field>
					<Button
						type="button"
						color="secondary"
						class="self-end"
						onclick={() => remove(index)}
					>
						{m.type_recipient_remove({ number })}
					</Button>
				</div>
			{/each}
			{#if form.recipients.some(({ access }) => access === "internal")}
				<P role="note">{m.type_internal_note()}</P>
			{/if}
			<div>
				<Button
					type="button"
					color="secondary"
					data-add-recipient
					onclick={add}
				>
					{m.type_recipient_add()}
				</Button>
			</div>
			{#if form.recipients.length > 0}
				<div>
					<Checkbox bind:checked={form.dryRun}>{m.type_dry_run()}</Checkbox>
				</div>
				<P class="text-sm text-muted">
					{m.type_templates_hint({
						example: "{{ protocol.title }}",
						names: VARIABLES,
					})}
				</P>
				{#if answer?.noTemplate}
					<Alert kind="danger">{m.type_template_missing()}</Alert>
				{/if}
				{#each languages as { tag, name } (tag)}
					<fieldset class="space-y-2 rounded border border-border p-2">
						<legend class="text-sm font-medium" lang={tag}>{name}</legend>
						<Field
							label={m.setting_template_subject()}
							error={errorOf(tag, "subject")}
						>
							<Input
								bind:value={form.templates[tag]!.subject}
								maxlength={300}
							/>
						</Field>
						<Field
							label={m.setting_template_body()}
							error={errorOf(tag, "body")}
						>
							<Textarea
								bind:value={form.templates[tag]!.body}
								rows={5}
								maxlength={20_000}
							/>
						</Field>
					</fieldset>
				{/each}
			{/if}
			{#if outcome === "saved"}
				<P role="status">{m.type_settings_saved()}</P>
				{#each answer!.warnings as { target, reason }, index (index)}
					<Alert kind="warning">{warnings[reason]({ target })}</Alert>
				{/each}
			{:else if outcome === "refused"}
				<Alert kind="danger">{m.type_settings_not_saved()}</Alert>
			{:else if outcome === "failed"}
				<Alert kind="danger">{m.type_settings_save_failed()}</Alert>
			{/if}
		{/if}
	</fieldset>
{/if}
