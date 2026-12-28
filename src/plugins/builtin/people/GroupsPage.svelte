<!--
	The Groups admin page: the people groups, the form to add one and the editor of the chosen group's
	members, their roles and vote weights. A group grants no permissions. The page needs JavaScript.
-->
<script lang="ts">
	import { Slot, usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Badge,
		Button,
		ConfirmDialog,
		type ConfirmationSnippet,
		type ComboboxOption,
		DataTable,
		Field,
		Heading,
		Input,
		NoScriptNotice,
		requestConfirmation,
		Textarea,
		toast,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import CsvPanel from "./CsvPanel.svelte";
	import { errorText } from "./errors.ts";
	import { m } from "./i18n.gen.js";
	import PersonPicker from "./PersonPicker.svelte";

	const actions = usePluginActions("builtin:people");
	type Group = NonNullable<Awaited<ReturnType<typeof actions.getGroup>>>;
	type Summary = Awaited<ReturnType<typeof actions.listGroups>>[number];

	let groups = $state<Summary[]>([]);
	let group = $state<Group | undefined>();
	let roles = $state<Record<string, string>>({});
	/** The vote weight as typed; empty means 1. */
	let weights = $state<Record<string, string>>({});
	let order = $state<string[]>([]);
	let added = $state<ComboboxOption[]>([]);
	let failure = $state(false);
	let error = $state<string | undefined>();
	let draft = $state({ handle: "", displayName: "", description: "" });

	async function load() {
		failure = false;
		try {
			groups = await actions.listGroups({ includeArchived: true });
		} catch {
			failure = true;
		}
	}
	onMount(load);

	async function open(groupId: string) {
		error = undefined;
		added = [];
		group = (await actions.getGroup({ groupId })) ?? undefined;
		order = group?.members.map((member) => member.personId) ?? [];
		roles = Object.fromEntries(
			(group?.members ?? []).map((member) => [
				member.personId,
				member.role ?? "",
			]),
		);
		weights = Object.fromEntries(
			(group?.members ?? []).map((member) => [
				member.personId,
				member.weight === null ? "" : String(member.weight),
			]),
		);
	}

	/** A typed weight: empty for 1, otherwise the number (the server refuses one that is not valid). */
	function weightOf(personId: string): { weight?: number } {
		const typed = weights[personId]?.trim() ?? "";
		return typed === "" ? {} : { weight: Number(typed) };
	}

	async function run(
		call: () => Promise<{ ok: true } | { ok: false; error: string }>,
		handle = "",
	): Promise<boolean> {
		const result = await call();
		if (!result.ok) {
			error = errorText(result.error, undefined, handle);
			return false;
		}
		error = undefined;
		toast(m.saved(), "success");
		await load();
		await open(group!.groupId);
		return true;
	}

	/** After an import: the list, and the open group with its new members. */
	async function imported() {
		await load();
		if (group) await open(group.groupId);
	}

	async function create(event: SubmitEvent) {
		event.preventDefault();
		const created = await actions.createGroup({
			handle: draft.handle,
			displayName: draft.displayName,
			...(draft.description.trim() ? { description: draft.description } : {}),
		});
		if (!created.ok) {
			error = errorText(
				created.error,
				undefined,
				draft.handle.trim().toLowerCase(),
			);
			return;
		}
		draft = { handle: "", displayName: "", description: "" };
		await load();
		await open(created.value.groupId);
		toast(m.group_created(), "success");
	}

	/** The people of the editor: the group's members plus the ones just added, with their names. */
	const names = $derived(
		new Map([
			...group!.members.map(
				(member) => [member.personId, member.displayName] as const,
			),
			...added
				.filter((option) => option.value.startsWith("person:"))
				.map((option) => [option.value.slice(7), option.label] as const),
		]),
	);
	const rows = $derived([
		...order,
		...added
			.map((option) => option.value.slice(7))
			.filter((id) => !order.includes(id)),
	]);

	async function saveMembers() {
		const current = group!;
		await run(() =>
			actions.setGroupMembers({
				groupId: current.groupId,
				members: rows.map((personId) => ({
					personId,
					...(roles[personId]?.trim() ? { role: roles[personId] } : {}),
					...weightOf(personId),
				})),
			}),
		);
		added = [];
	}

	function removeMember(personId: string) {
		order = order.filter((id) => id !== personId);
		added = added.filter((option) => option.value !== `person:${personId}`);
	}

	async function toggleArchived() {
		const current = group!;
		if (!current.archived) {
			if (!(await requestConfirmation(confirmArchive, current.displayName)))
				return;
		}
		await run(() =>
			actions.setGroupArchived({
				groupId: current.groupId,
				archived: !current.archived,
			}),
		);
	}
</script>

{#snippet confirmArchive({
	confirm,
	abort,
	data,
}: Parameters<ConfirmationSnippet<string>>[0])}
	<ConfirmDialog
		title={m.group_archive_title({ name: data })}
		confirmLabel={m.group_archive()}
		danger
		onconfirm={confirm}
		onabort={abort}
	>
		{m.group_archive_consequence()}
	</ConfirmDialog>
{/snippet}

<Heading level={1}>{m.page_groups_title()}</Heading>
<NoScriptNotice />

{#if failure}
	<Alert kind="danger">{m.loading_failed()}</Alert>
{:else}
	{#if error}<Alert kind="danger">{error}</Alert>{/if}

	<DataTable
		caption={m.table_groups()}
		key={(row) => row.groupId}
		rows={groups}
		columns={[
			{ id: "name", header: m.column_name(), rowHeader: true, cell: nameCell },
			{ id: "handle", header: m.column_handle(), cell: handleCell },
			{ id: "status", header: m.column_status(), cell: statusCell },
		]}
	>
		{#snippet empty()}{m.empty_groups()}{/snippet}
	</DataTable>

	{#if group}
		<section class="my-3 flex flex-col gap-2" aria-labelledby="group-card">
			<Heading level={2} id="group-card">{group.displayName}</Heading>
			{#if group.description}<p>{group.description}</p>{/if}
			<Heading level={3}>{m.group_members()}</Heading>
			{#if rows.length === 0}
				<p>{m.group_no_members()}</p>
			{:else}
				<ul class="flex flex-col gap-1">
					{#each rows as personId (personId)}
						<li class="flex flex-wrap items-center gap-2">
							<span>{names.get(personId)!}</span>
							<Field label={m.member_role({ name: names.get(personId)! })}>
								<Input bind:value={roles[personId]} />
							</Field>
							<Field
								label={m.member_weight({ name: names.get(personId)! })}
								hint={m.member_weight_hint()}
							>
								<Input inputmode="numeric" bind:value={weights[personId]} />
							</Field>
							<Button
								color="secondary"
								onclick={() => removeMember(personId)}
								aria-label={m.member_remove({
									name: names.get(personId)!,
								})}
							>
								{m.cancel()}
							</Button>
						</li>
					{/each}
				</ul>
			{/if}
			<Field label={m.group_add_members()}>
				<PersonPicker multiple bind:selected={added} />
			</Field>
			<div class="flex gap-2">
				<Button onclick={saveMembers}>{m.group_save_members()}</Button>
				<Button color="secondary" onclick={toggleArchived}>
					{group.archived ? m.group_restore() : m.group_archive()}
				</Button>
			</div>
			<Slot
				name="builtin:people/people-group.card"
				props={{ groupId: group.groupId }}
			/>
		</section>
	{/if}

	<section class="my-3" aria-labelledby="add-group">
		<Heading level={2} id="add-group">{m.group_add()}</Heading>
		<form class="flex max-w-xl flex-col gap-2" onsubmit={create}>
			<Field label={m.field_display_name()} required>
				<Input bind:value={draft.displayName} required />
			</Field>
			<Field
				label={m.group_field_handle()}
				hint={m.group_hint_handle()}
				required
			>
				<Input bind:value={draft.handle} required />
			</Field>
			<Field label={m.group_field_description()}>
				<Textarea bind:value={draft.description} />
			</Field>
			<div><Button type="submit">{m.group_add()}</Button></div>
		</form>
	</section>

	<CsvPanel file="memberships" onimported={imported} />
{/if}

{#snippet nameCell(row: Summary)}
	<Button
		color="secondary"
		aria-label={m.open_group({ name: row.displayName })}
		onclick={() => open(row.groupId)}
	>
		{row.displayName}
	</Button>
{/snippet}
{#snippet handleCell(row: Summary)}{`@${row.handle}`}{/snippet}
{#snippet statusCell(row: Summary)}
	{#if row.archived}<Badge color="warning">{m.status_archived()}</Badge>{/if}
{/snippet}
