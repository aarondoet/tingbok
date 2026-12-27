<!--
	The People admin page: a searchable list of people, the form to add one and the card of the chosen
	person with its critical actions (archive, merge, link to an account, forget), each behind a
	confirmation, and the export of their data. The page needs JavaScript. Reading the list needs `builtin:people.manage`.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Checkbox,
		ConfirmDialog,
		type ConfirmationSnippet,
		Combobox,
		type ComboboxOption,
		DataTable,
		Field,
		Heading,
		Input,
		NoScriptNotice,
		requestConfirmation,
		Select,
		Textarea,
		toast,
	} from "@tingbok/plugin-sdk/ui";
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
			people = await actions.listPeople({
				query,
				kinds: kinds(),
				includeArchived,
			});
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
	});

	function startEdit() {
		const current = card!;
		edit = {
			displayName: current.displayName,
			email: current.email ?? "",
			locale: current.locale ?? "",
			note: current.note ?? "",
			reminders: current.reminders,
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
				}),
			)
		) {
			editing = false;
		}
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

	async function archive() {
		const current = card!;
		if (!(await requestConfirmation(confirmArchive, current.displayName)))
			return;
		const first = await actions.archivePerson({ personId: current.personId });
		if (first.ok || first.error !== "archive-denied") {
			await run(async () => first);
			return;
		}
		overrideReason = "";
		const denial = first.reasons ?? [];
		if (!(await requestConfirmation(confirmOverride, denial.join(", "))))
			return;
		await run(() =>
			actions.archivePerson({
				personId: current.personId,
				overrideReason,
			}),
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
		await run(
			() =>
				actions.mergePeople({
					fromPersonId: current.personId,
					intoPersonId: target,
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
		await run(() => actions.forgetPerson({ personId: current.personId }));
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
}: Parameters<ConfirmationSnippet<string>>[0])}
	<ConfirmDialog
		title={m.archive_override_title({ name: card!.displayName })}
		confirmLabel={m.archive_override_confirm()}
		danger
		onconfirm={() => overrideReason.trim() && confirm()}
		onabort={abort}
	>
		<p>{m.archive_override_consequence({ reasons: data })}</p>
		<Field label={m.archive_override_reason()} required>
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
			<PersonChip person={card} badges={card.badges} />
			{#if card.mergedInto}<p>{m.card_merged({ id: card.mergedInto })}</p>{/if}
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
				{:else}
					<dl class="grid max-w-xl grid-cols-[auto_1fr] gap-x-3 gap-y-1">
						<dt>{m.field_email()}</dt>
						<dd>{card.email ?? ""}</dd>
						<dt>{m.field_locale()}</dt>
						<dd>{card.locale ?? ""}</dd>
						<dt>{m.field_note()}</dt>
						<dd>{card.note ?? ""}</dd>
					</dl>
				{/if}
			{/if}
			<p>
				{card.userId
					? m.card_account({ userId: card.userId })
					: m.card_no_account()}
			</p>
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
			{#if !card.mergedInto}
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

	<section class="my-3" aria-labelledby="add-person">
		<Heading level={2} id="add-person">{m.add_person()}</Heading>
		<form class="flex max-w-xl flex-col gap-2" onsubmit={create}>
			<Field label={m.field_display_name()} required>
				<Input bind:value={draft.displayName} required oninput={checkSimilar} />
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
			<Field label={m.field_note()}><Textarea bind:value={draft.note} /></Field>
			<div><Button type="submit">{m.create()}</Button></div>
		</form>
	</section>

	<CsvPanel file="people" onimported={load} />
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
