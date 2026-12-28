<!-- What an editor does with a draft: change it, add files, see who will vote, start the vote, delete it. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		A,
		Alert,
		Button,
		ConfirmDialog,
		type ConfirmationSnippet,
		Field,
		Heading,
		NoScriptNotice,
		P,
		requestConfirmation,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import type { ResolutionView } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { draftProblem, uploadProblem } from "./labels.ts";
	import { draftPage } from "./paths.ts";
	import { uploadFile } from "./upload.ts";

	type Props = { view: ResolutionView; reload: () => Promise<void> };
	const { view, reload }: Props = $props();

	const actions = usePluginActions("tingbok:circulation");
	const inType = $derived({ typeId: view.typeId, id: view.id });
	type Electorate = Awaited<ReturnType<typeof actions.electorate>>;
	let electorate = $state.raw<Electorate>();
	let problem = $state("");
	let busy = $state(false);

	onMount(async () => {
		// Only a hint: the start checks who votes again.
		electorate = await actions.electorate(inType).catch(() => undefined);
	});

	/** Does something that answers with a problem, or with none. */
	async function run(work: () => Promise<string | undefined>) {
		problem = "";
		busy = true;
		try {
			problem = (await work()) ?? "";
			await reload();
		} catch {
			problem = m.action_failed();
		} finally {
			busy = false;
		}
	}

	async function start() {
		if (!(await requestConfirmation(confirmStart, electorate))) return;
		await run(async () => {
			const { problem: found } = await actions.start(inType);
			return found && draftProblem(found);
		});
	}
	async function remove() {
		if (!(await requestConfirmation(confirmRemove, undefined))) return;
		await run(async () =>
			(await actions.removeDraft(inType)).done ? undefined : m.action_failed(),
		);
	}
	const add = (input: HTMLInputElement) =>
		run(async () => {
			const files = [...input.files!];
			// The same file can be chosen again.
			input.value = "";
			for (const file of files) {
				const found = await uploadFile(view, file);
				if (found !== undefined) return uploadProblem(found, file.name);
			}
			return undefined;
		});
	const removeFile = (file: string) =>
		run(async () =>
			(await actions.removeFile({ ...inType, file })).done
				? undefined
				: m.action_failed(),
		);
</script>

{#snippet confirmStart({
	confirm,
	abort,
	data: found,
}: Parameters<ConfirmationSnippet<Electorate | undefined>>[0])}
	<ConfirmDialog
		title={m.start_title({ id: view.id })}
		confirmLabel={m.start()}
		onconfirm={confirm}
		onabort={abort}
	>
		<P>{m.start_text()}</P>
		{#if found !== undefined}
			<P>{m.voters_count({ count: found.voters })}</P>
		{/if}
	</ConfirmDialog>
{/snippet}
{#snippet confirmRemove({
	confirm,
	abort,
}: Parameters<ConfirmationSnippet<undefined>>[0])}
	<ConfirmDialog
		title={m.remove_draft_title({ id: view.id })}
		confirmLabel={m.remove_draft()}
		danger
		onconfirm={confirm}
		onabort={abort}
	>
		<P>{m.remove_draft_text()}</P>
	</ConfirmDialog>
{/snippet}

<section class="space-y-3" aria-labelledby="circulation-draft">
	<Heading level={2} id="circulation-draft">{m.draft_tools()}</Heading>
	<P>{m.draft_hint()}</P>
	<NoScriptNotice />
	<P>
		<A standalone href={draftPage(view.typeId, view.id)}>{m.draft_edit()}</A>
	</P>
	<Field label={m.file_add()} hint={m.file_add_hint()}>
		<input
			id="circulation-file"
			type="file"
			multiple
			class="block text-sm"
			disabled={busy}
			aria-label={m.file_add()}
			onchange={({ currentTarget }) => add(currentTarget)}
		/>
	</Field>
	{#if view.files.length > 0}
		<div class="flex flex-wrap gap-2">
			{#each view.files as file (file.id)}
				<Button
					color="secondary"
					disabled={busy}
					onclick={() => removeFile(file.id)}
				>
					{m.file_remove({ name: file.name })}
				</Button>
			{/each}
		</div>
	{/if}
	{#if electorate !== undefined}
		<P>{m.voters_count({ count: electorate.voters })}</P>
		{#if electorate.unreachable.length > 0}
			<Alert kind="warning">
				{m.voters_unreachable({ names: electorate.unreachable.join(", ") })}
			</Alert>
		{/if}
	{/if}
	<div class="flex flex-wrap gap-2">
		<Button color="primary" disabled={busy} onclick={start}>{m.start()}</Button>
		<Button color="secondary" disabled={busy} onclick={remove}>
			{m.remove_draft()}
		</Button>
	</div>
	{#if problem !== ""}
		<Alert kind="danger"><p role="alert">{problem}</p></Alert>
	{/if}
</section>
