<!--
	The People page: a searchable list of people and the card of the chosen person, with the fields other
	plugins add. Whoever manages the people also gets the form to add one, the CSV files, and on the card the
	critical actions (archive, merge, link to an account, forget), each behind a confirmation, and the export of
	their data. The server leaves out what a reader may not see. The page needs JavaScript.
-->
<script lang="ts">
	import { Slot, usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Checkbox,
		ConfirmDialog,
		type ConfirmationSnippet,
		Combobox,
		type ComboboxOption,
		DataTable,
		DatePicker,
		Field,
		Heading,
		Input,
		NoScriptNotice,
		requestConfirmation,
		Select,
		Textarea,
		toast,
	} from "@tingbok/plugin-sdk/ui";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import { onMount } from "svelte";
	import CsvPanel from "./CsvPanel.svelte";
	import ExportPerson from "./ExportPerson.svelte";
	import { m } from "./i18n.gen.js";
	import PersonChip from "./PersonChip.svelte";
	import PersonPicker from "./PersonPicker.svelte";
	import { errorText } from "./errors.ts";
	import type { PersonSummary } from "./types.ts";

	const actions = usePluginActions("builtin:people");

	type Card = NonNullable<Awaited<ReturnType<typeof actions.getPerson>>>;
	type Similar = Awaited<ReturnType<typeof actions.similarPeople>>;

	let people = $state<PersonSummary[]>([]);
	let manages = $state(false);
	let query = $state("");
	let kind = $state("");
	let includeArchived = $state(false);
	let failure = $state<"forbidden" | "failed" | undefined>();
	let error = $state<string | undefined>();
	let card = $state<Card | undefined>();
	let editing = $state(false);

	const kinds = (): ("member" | "guest" | "contact")[] =>
		kind ? [kind as "member"] : [];

	async function load() {
		failure = undefined;
		try {
			({ people, manages } = await actions.listPeople({
				query,
				kinds: kinds(),
				includeArchived,
			}));
		} catch (caught) {
			failure =
				(caught as { status?: number }).status === 403 ? "forbidden" : "failed";
		}
	}
	onMount(load);

	async function open(personId: string) {
		error = undefined;
		editing = false;
		card = (await actions.getPerson({ personId })) ?? undefined;
	}

	/** Runs a refusable action: toasts the result, shows the refusal, reloads the list and the card. */
	async function run(
		call: () => Promise<
			| { ok: true }
			| { ok: false; error: string; reasons?: string[] | undefined }
		>,
		reopen?: string,
	): Promise<boolean> {
		const result = await call();
		if (!result.ok) {
			error = errorText(result.error, result.reasons);
			return false;
		}
		error = undefined;
		toast(m.saved(), "success");
		await load();
		const id = reopen ?? card?.personId;
		if (id) await open(id);
		return true;
	}

	// -- Adding a person ---------------------------------------------------------------------------

	let draft = $state({
		displayName: "",
		kind: "guest",
		handle: "",
		email: "",
		note: "",
	});
	let similar = $state<Similar>([]);

	let latestCheck = 0;
	/** Looks for people with the typed name as it is typed, so the hint is there before a click on Create. */
	async function checkSimilar() {
		const check = (latestCheck += 1);
		const found = draft.displayName.trim()
			? await actions.similarPeople({ displayName: draft.displayName })
			: [];
		if (check === latestCheck) similar = found;
	}

	async function create(event: SubmitEvent) {
		event.preventDefault();
		const created = await actions.createPerson({
			displayName: draft.displayName,
			kind: draft.kind as "guest",
			...(draft.handle.trim() ? { handle: draft.handle } : {}),
			...(draft.email.trim() ? { email: draft.email } : {}),
			...(draft.note.trim() ? { note: draft.note } : {}),
		});
		if (!created.ok) {
			error = errorText(created.error);
			return;
		}
		draft = { displayName: "", kind: "guest", handle: "", email: "", note: "" };
		similar = [];
		await run(async () => created, created.value.personId);
	}

	// -- Editing -----------------------------------------------------------------------------------

	let edit = $state({
		displayName: "",
		email: "",
		locale: "",
		note: "",
		reminders: true,
		fields: {} as Record<string, string>,
	});

	function startEdit() {
		const current = card!;
		const details = current.details!;
		edit = {
			displayName: current.displayName,
			email: details.email ?? "",
			locale: details.locale ?? "",
			note: details.note ?? "",
			reminders: current.reminders,
			fields: Object.fromEntries(
				current.fields.map(({ key, value }) => [key, value]),
			),
		};
		editing = true;
	}

	async function saveEdit(event: SubmitEvent) {
		event.preventDefault();
		const id = card!.personId;
		if (
			await run(() =>
				actions.updatePerson({
					personId: id,
					displayName: edit.displayName,
					email: edit.email.trim() || null,
					locale: edit.locale.trim() || null,
					note: edit.note.trim() || null,
					reminders: edit.reminders,
					fields: $state.snapshot(edit.fields),
				}),
			)
		) {
			editing = false;
		}
	}

	const dateOf = (text: string) =>
		text === "" ? undefined : Temporal.PlainDate.from(text);

	/** A date in the reader's format and a choice by its name; anything else as it was typed. */
	function shownValue({ type, options, value }: Card["fields"][number]) {
		const date = type === "date" ? dateOf(value) : undefined;
		if (date) return m.date({ date });
		return options.find((option) => option.value === value)?.label ?? value;
	}

	// -- The critical actions ----------------------------------------------------------------------

	let overrideReason = $state("");
	let mergeTarget = $state<ComboboxOption[]>([]);
	let linkAccount = $state<ComboboxOption | undefined>();

	const accounts = async (text: string) =>
		(await actions.searchAccounts({ query: text })).map((account) => ({
			value: account.id,
			label: `${account.name} (${account.username ?? account.email})`,
		}));

	type Critical = "archive" | "merge" | "forget";
	const overrideTexts = {
		archive: {
			title: m.archive_override_title,
			go: m.archive_override_confirm,
		},
		merge: { title: m.merge_override_title, go: m.merge_override_confirm },
		forget: { title: m.forget_override_title, go: m.forget_override_confirm },
	} as const;

	/** Runs an action other plugins may object to: with their reasons the admin decides whether to go on. */
	async function runCritical(
		kind: Critical,
		call: (override: {
			overrideReason?: string;
		}) => Promise<
			| { ok: true }
			| { ok: false; error: string; reasons?: string[] | undefined }
		>,
		reopen?: string,
	) {
		const first = await call({});
		if (first.ok || first.error !== `${kind}-denied`) {
			await run(async () => first, reopen);
			return;
		}
		overrideReason = "";
		const reasons = (first.reasons ?? []).join(", ");
		if (!(await requestConfirmation(confirmOverride, { kind, reasons })))
			return;
		await run(() => call({ overrideReason }), reopen);
	}

	async function archive() {
		const { personId, displayName } = card!;
		if (!(await requestConfirmation(confirmArchive, displayName))) return;
		await runCritical("archive", (override) =>
			actions.archivePerson({ personId, ...override }),
		);
	}

	async function restore() {
		await run(() => actions.restorePerson({ personId: card!.personId }));
	}

	async function merge() {
		const current = card!;
		mergeTarget = [];
		if (!(await requestConfirmation(confirmMerge, current.displayName))) return;
		const target = mergeTarget[0]?.value.replace(/^person:/, "");
		if (!target) return;
		await runCritical(
			"merge",
			(override) =>
				actions.mergePeople({
					fromPersonId: current.personId,
					intoPersonId: target,
					...override,
				}),
			target,
		);
	}

	async function link() {
		const current = card!;
		linkAccount = undefined;
		if (!(await requestConfirmation(confirmLink, current.displayName))) return;
		if (!linkAccount) return;
		await run(() =>
			actions.linkPerson({
				personId: current.personId,
				userId: linkAccount!.value,
			}),
		);
	}

	async function forget() {
		const current = card!;
		if (!(await requestConfirmation(confirmForget, current.displayName)))
			return;
		await runCritical("forget", (override) =>
			actions.forgetPerson({ personId: current.personId, ...override }),
		);
	}
</script>

{#snippet confirmArchive({
	confirm,
	abort,
	data,
}: Parameters<ConfirmationSnippet<string>>[0])}
	<ConfirmDialog
		title={m.archive_title({ name: data })}
		confirmLabel={m.archive()}
		danger
		onconfirm={confirm}
		onabort={abort}
	>
		{m.archive_consequence()}
	</ConfirmDialog>
{/snippet}

{#snippet confirmOverride({
	confirm,
	abort,
	data,
}: Parameters<ConfirmationSnippet<{ kind: Critical; reasons: string }>>[0])}
	<ConfirmDialog
		title={overrideTexts[data.kind].title({ name: card!.displayName })}
		confirmLabel={overrideTexts[data.kind].go()}
		danger
		onconfirm={() => overrideReason.trim() && confirm()}
		onabort={abort}
	>
		<p>{m.override_consequence({ reasons: data.reasons })}</p>
		<Field label={m.override_reason()} required>
			<Input bind:value={overrideReason} />
		</Field>
	</ConfirmDialog>
{/snippet}

{#snippet confirmMerge({
	confirm,
	abort,
	data,
}: Parameters<ConfirmationSnippet<string>>[0])}
	<ConfirmDialog
		title={m.merge_title({ name: data })}
		confirmLabel={m.merge_confirm()}
		danger
		onconfirm={confirm}
		onabort={abort}
	>
		<p>{m.merge_consequence({ name: data })}</p>
		<Field label={m.merge_target()}>
			<PersonPicker bind:selected={mergeTarget} />
		</Field>
	</ConfirmDialog>
{/snippet}

{#snippet confirmLink({
	confirm,
	abort,
	data,
}: Parameters<ConfirmationSnippet<string>>[0])}
	<ConfirmDialog
		title={m.link_title({ name: data })}
		confirmLabel={m.link_confirm()}
		onconfirm={confirm}
		onabort={abort}
	>
		<p>{m.link_consequence({ name: data })}</p>
		<Field label={m.link_account()}>
			<Combobox bind:selected={linkAccount} search={accounts} />
		</Field>
	</ConfirmDialog>
{/snippet}

{#snippet confirmForget({
	confirm,
	abort,
	data,
}: Parameters<ConfirmationSnippet<string>>[0])}
	<ConfirmDialog
		title={m.forget_title({ name: data })}
		confirmLabel={m.forget_confirm()}
		confirmName={data}
		danger
		onconfirm={confirm}
		onabort={abort}
	>
		{m.forget_consequence()}
	</ConfirmDialog>
{/snippet}

<Heading level={1}>{m.page_people_title()}</Heading>
<NoScriptNotice />

{#if failure}
	<Alert kind="danger">
		{failure === "forbidden" ? m.no_access() : m.loading_failed()}
	</Alert>
{:else}
	{#if error}<Alert kind="danger">{error}</Alert>{/if}

	<form
		class="my-2 flex flex-wrap items-end gap-2"
		role="search"
		onsubmit={(event) => {
			event.preventDefault();
			load();
		}}
	>
		<Field label={m.search_label()}>
			<Input type="search" bind:value={query} />
		</Field>
		<Field label={m.filter_kind()}>
			<Select bind:value={kind} onchange={load}>
				<option value="">{m.filter_all_kinds()}</option>
				<option value="member">{m.kind_member()}</option>
				<option value="guest">{m.kind_guest()}</option>
				<option value="contact">{m.kind_contact()}</option>
			</Select>
		</Field>
		<Checkbox bind:checked={includeArchived} onchange={load}>
			{m.filter_archived()}
		</Checkbox>
	</form>

	<DataTable
		caption={m.table_people()}
		key={(row) => row.personId}
		rows={people}
		columns={[
			{ id: "name", header: m.column_name(), rowHeader: true, cell: nameCell },
			{ id: "handle", header: m.column_handle(), cell: handleCell },
			{ id: "id", header: m.column_id(), cell: idCell },
		]}
	>
		{#snippet empty()}{m.empty_people()}{/snippet}
	</DataTable>

	{#if card}
		<section class="my-3 flex flex-col gap-2" aria-labelledby="person-card">
			<Heading level={2} id="person-card">
				{m.person_card({ id: card.personId })}
			</Heading>
			<PersonChip person={card} badges={card.details?.badges ?? []} />
			{#if card.handle}<p>{`@${card.handle}`}</p>{/if}
			{#if !card.forgotten}
				{#if editing}
					<form class="flex max-w-xl flex-col gap-2" onsubmit={saveEdit}>
						<Field label={m.field_display_name()} required>
							<Input bind:value={edit.displayName} required />
						</Field>
						<Field label={m.field_email()}>
							<Input type="email" bind:value={edit.email} />
						</Field>
						<Field label={m.field_locale()}>
							<Input bind:value={edit.locale} />
						</Field>
						<Field label={m.field_note()}>
							<Textarea bind:value={edit.note} />
						</Field>
						<Checkbox bind:checked={edit.reminders}>
							{m.field_reminders()}
						</Checkbox>
						{#each card.fields as field (field.key)}
							<Field label={field.label} hint={field.hint}>
								{#if field.type === "multiline"}
									<Textarea bind:value={edit.fields[field.key]} />
								{:else if field.type === "choice"}
									<Select bind:value={edit.fields[field.key]}>
										<option value="">{m.choice_none()}</option>
										{#each field.options as option (option.value)}
											<!-- The value is spread: a plain `value={…}` makes Svelte add a fallback for a missing value, which can never be taken. -->
											<option {...{ value: option.value }}>
												{option.label}
											</option>
										{/each}
									</Select>
								{:else if field.type === "date"}
									<DatePicker
										bind:value={
											() => dateOf(edit.fields[field.key]!),
											(date) =>
												(edit.fields[field.key] = date?.toString() ?? "")
										}
									/>
								{:else}
									<Input bind:value={edit.fields[field.key]} />
								{/if}
							</Field>
						{/each}
						<div class="flex gap-2">
							<Button type="submit">{m.save()}</Button>
							<Button
								type="button"
								color="secondary"
								onclick={() => (editing = false)}
							>
								{m.cancel()}
							</Button>
						</div>
					</form>
				{:else if card.details || card.fields.length > 0}
					<dl class="grid max-w-xl grid-cols-[auto_1fr] gap-x-3 gap-y-1">
						{#if card.details}
							<dt>{m.field_email()}</dt>
							<dd>{card.details.email ?? ""}</dd>
							<dt>{m.field_locale()}</dt>
							<dd>{card.details.locale ?? ""}</dd>
							<dt>{m.field_note()}</dt>
							<dd>{card.details.note ?? ""}</dd>
						{/if}
						{#each card.fields as field (field.key)}
							<dt>{field.label}</dt>
							<dd class="whitespace-pre-line">{shownValue(field)}</dd>
						{/each}
					</dl>
				{/if}
			{/if}
			{#if card.details}
				<p>
					{card.details.userId
						? m.card_account({ userId: card.details.userId })
						: m.card_no_account()}
				</p>
			{/if}
			<Heading level={3}>{m.card_groups()}</Heading>
			{#if card.groups.length === 0}
				<p>{m.card_no_groups()}</p>
			{:else}
				<ul>
					{#each card.groups as group (group.groupId)}
						<li>
							{group.role
								? m.card_role({ group: group.displayName, role: group.role })
								: group.displayName}
						</li>
					{/each}
				</ul>
			{/if}
			<Slot
				name="builtin:people/person.card"
				props={{ personId: card.personId }}
			/>
			{#if card.details}
				<div class="flex flex-wrap gap-2">
					{#if !card.forgotten}
						<Button color="secondary" onclick={startEdit}>{m.edit()}</Button>
					{/if}
					{#if card.archived}
						<Button color="secondary" onclick={restore}>{m.restore()}</Button>
					{:else}
						<Button color="secondary" onclick={archive}>{m.archive()}</Button>
					{/if}
					<Button color="secondary" onclick={merge}>{m.merge()}</Button>
					{#if card.kind !== "member" && !card.forgotten}
						<Button color="secondary" onclick={link}>{m.link()}</Button>
					{/if}
					{#if !card.forgotten}
						<Button color="danger" onclick={forget}>{m.forget()}</Button>
					{/if}
				</div>
				{#if !card.forgotten}
					{#key card.personId}
						<ExportPerson personId={card.personId} />
					{/key}
				{/if}
			{/if}
		</section>
	{/if}

	{#if manages}
		<section class="my-3" aria-labelledby="add-person">
			<Heading level={2} id="add-person">{m.add_person()}</Heading>
			<form class="flex max-w-xl flex-col gap-2" onsubmit={create}>
				<Field label={m.field_display_name()} required>
					<Input
						bind:value={draft.displayName}
						required
						oninput={checkSimilar}
					/>
				</Field>
				{#each similar as other (other.personId)}
					<Alert kind="info">
						{m.similar_hint({ name: other.displayName, id: other.personId })}
						{#if other.note}{m.similar_note({ note: other.note })}{/if}
					</Alert>
				{/each}
				<Field label={m.field_kind()}>
					<Select bind:value={draft.kind}>
						<option value="guest">{m.kind_guest()}</option>
						<option value="contact">{m.kind_contact()}</option>
					</Select>
				</Field>
				<Field label={m.field_handle()} hint={m.hint_handle()}>
					<Input bind:value={draft.handle} />
				</Field>
				<Field label={m.field_email()}>
					<Input type="email" bind:value={draft.email} />
				</Field>
				<Field label={m.field_note()}>
					<Textarea bind:value={draft.note} />
				</Field>
				<div><Button type="submit">{m.create()}</Button></div>
			</form>
		</section>

		<CsvPanel file="people" onimported={load} />
	{/if}
{/if}

{#snippet nameCell(row: PersonSummary)}
	<Button color="secondary" onclick={() => open(row.personId)}>
		<PersonChip person={row} />
	</Button>
{/snippet}
{#snippet handleCell(row: PersonSummary)}{row.handle
		? `@${row.handle}`
		: ""}{/snippet}
{#snippet idCell(row: PersonSummary)}{row.personId}{/snippet}
