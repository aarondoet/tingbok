<!--
	The section of the meeting type form with the kinds of resolutions of the type. A kind is saved on its own; one that
	is still open in the form is saved with the meeting type. Needs JavaScript, and shows nothing without it.
-->
<script lang="ts">
	import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Button, ConfirmDialog, P } from "@tingbok/plugin-sdk/ui";
	import { onMount, tick } from "svelte";
	import { m } from "./i18n.gen.js";
	import KindForm from "./KindForm.svelte";
	import { kindProblem } from "./labels.ts";

	const { typeId, registerSave }: TypeFormSectionProps = $props();

	const actions = usePluginActions("tingbok:circulation");
	type Stored = Awaited<ReturnType<typeof actions.kinds>>;
	type Kind = Stored["kinds"][number];
	type Entered = Omit<Kind, "id"> & { id?: string };

	let phase = $state<"loading" | "failed" | "ready">();
	let stored = $state.raw<Stored>();
	/** The kind in the form; without an ID a new one. */
	let form = $state.raw<Entered>();
	let fields = $state<ReturnType<typeof KindForm>>();
	let removing = $state.raw<Kind>();
	let notice = $state("");
	let problem = $state("");
	let section = $state<HTMLFieldSetElement>();

	async function load() {
		stored = await actions.kinds({ typeId });
	}
	onMount(async () => {
		phase = "loading";
		phase = await load().then(
			() => "ready" as const,
			() => "failed" as const,
		);
	});

	/** Keeps the keyboard where the work goes on when the focused control disappears. */
	const focus = async (selector: string) => {
		await tick();
		section!.querySelector<HTMLElement>(selector)?.focus();
	};

	const fresh = ({ groups, categories }: Stored): Entered => ({
		name: m.kind_name_default(),
		groupId: groups[0]!.id,
		category: categories[0]!.id,
		participation: 50,
		unanimous: false,
		mode: "named",
		changeable: false,
		links: false,
		names: false,
		days: 7,
		remindDays: 2,
		recordTypeId: typeId,
		heading: m.kind_heading_default(),
	});

	function open(kind: Entered) {
		notice = "";
		problem = "";
		form = { ...kind };
		return focus("[data-kind-form] input");
	}
	function cancel() {
		form = undefined;
		problem = "";
		return focus("[data-add-kind]");
	}

	/** Saves the kind in the form. Without one there is nothing to save. */
	async function save(): Promise<boolean> {
		if (form === undefined) return true;
		notice = "";
		problem = "";
		try {
			const answer = await actions.saveKind({
				typeId,
				...(form.id === undefined ? {} : { id: form.id }),
				...fields!.entered(),
			});
			if (answer.problem !== undefined) {
				problem = kindProblem(answer.problem);
				return false;
			}
			form = undefined;
			notice = m.kind_saved();
			await load();
			return true;
		} catch {
			problem = m.kind_save_failed();
			return false;
		}
	}
	async function saveNow() {
		if (await save()) await focus("[data-add-kind]");
	}
	async function remove({ id }: Kind) {
		removing = undefined;
		notice = "";
		problem = "";
		try {
			if ((await actions.removeKind({ typeId, id })).done) {
				notice = m.kind_removed();
			}
			await load();
		} catch {
			problem = m.kind_save_failed();
		}
		await focus("[data-add-kind]");
	}

	$effect(() => (phase === "ready" ? registerSave(save) : undefined));

	const canAdd = $derived(
		stored !== undefined &&
			stored.groups.length > 0 &&
			stored.categories.length > 0,
	);
</script>

{#if phase !== undefined}
	<fieldset class="space-y-2" bind:this={section}>
		<legend class="font-medium">{m.kinds()}</legend>
		{#if phase === "failed"}
			<Alert kind="danger">{m.kinds_failed()}</Alert>
		{:else if phase === "loading" || stored === undefined}
			<P role="status">{m.loading()}</P>
		{:else}
			<P class="text-sm text-muted">{m.kinds_hint()}</P>
			{#if stored.kinds.length > 0}
				<ul class="space-y-1">
					{#each stored.kinds as kind (kind.id)}
						<li class="flex flex-wrap items-center gap-2">
							<span>{kind.name}</span>
							<Button
								type="button"
								color="secondary"
								aria-label={m.kind_edit_label({ name: kind.name })}
								onclick={() => open(kind)}
							>
								{m.kind_edit()}
							</Button>
							<Button
								type="button"
								color="secondary"
								aria-label={m.kind_remove_label({ name: kind.name })}
								onclick={() => (removing = kind)}
							>
								{m.kind_remove()}
							</Button>
						</li>
					{/each}
				</ul>
			{/if}
			{#if form !== undefined}
				<div class="space-y-3 rounded border border-border p-2" data-kind-form>
					{#key form}
						<KindForm
							bind:this={fields}
							kind={form}
							groups={stored.groups}
							categories={stored.categories}
							types={stored.types}
						/>
					{/key}
					<div class="flex flex-wrap gap-2">
						<Button type="button" color="primary" onclick={saveNow}>
							{m.kind_save()}
						</Button>
						<Button type="button" color="secondary" onclick={cancel}>
							{m.cancel()}
						</Button>
					</div>
				</div>
			{:else if canAdd}
				<Button
					type="button"
					color="secondary"
					data-add-kind
					onclick={() => open(fresh(stored!))}
				>
					{m.kind_add()}
				</Button>
			{:else}
				<P>{m.kinds_need()}</P>
			{/if}
			<div role="status">
				{#if notice !== ""}<P>{notice}</P>{/if}
			</div>
			{#if problem !== ""}
				<Alert kind="danger"><p role="alert">{problem}</p></Alert>
			{/if}
		{/if}
	</fieldset>
{/if}

{#if removing !== undefined}
	{const target = $derived(removing)}
	<ConfirmDialog
		title={m.kind_remove_title({ name: target.name })}
		confirmLabel={m.kind_remove()}
		danger
		onconfirm={() => remove(target)}
		onabort={() => (removing = undefined)}
	>
		<P>{m.kind_remove_text()}</P>
	</ConfirmDialog>
{/if}
