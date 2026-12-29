<!--
	The section of the meeting type form that chooses where the protocols of the type are archived, and when. It sits
	inside the core form, so it registers its save with the form, which calls it after the type itself was saved.
	Needs JavaScript, and shows nothing without it.
-->
<script lang="ts">
	import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		ConfirmDialog,
		type ConfirmationSnippet,
		Field,
		P,
		requestConfirmation,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount, tick } from "svelte";
	import { m } from "./i18n.gen.js";
	import { momentText } from "./labels.ts";
	import type { Subscription } from "./types.ts";

	const { typeId, registerSave }: TypeFormSectionProps = $props();

	const actions = usePluginActions("tingbok:archive");
	type Stored = Awaited<ReturnType<typeof actions.typeSettings>>;

	let phase = $state<"loading" | "failed" | "ready">();
	let outcome = $state<"saved" | "refused" | "failed">();
	let earlier = $state<"sent" | "failed">();
	let offered = $state.raw<Pick<Stored, "choices" | "moments">>({
		choices: [],
		moments: [],
	});
	let rows = $state<Subscription[]>([]);
	let missing = $state(0);
	let section = $state<HTMLFieldSetElement>();

	const isFree = (id: string) => !rows.some(({ target }) => target === id);
	const free = $derived(offered.choices.filter(({ id }) => isFree(id)));
	const getsInternal = $derived(
		offered.choices.some(
			({ id, version }) => version === "complete" && !isFree(id),
		),
	);

	onMount(async () => {
		phase = "loading";
		try {
			const stored = await actions.typeSettings({ typeId });
			// A moment stays selectable that was chosen while its plugin was still active.
			const chosen = stored.targets.map(({ moment }) => moment);
			offered = {
				choices: stored.choices,
				moments: [...new Set([...stored.moments, ...chosen])],
			};
			rows = stored.targets;
			missing = stored.missing;
			phase = "ready";
		} catch {
			phase = "failed";
		}
	});

	const focus = async (selector: string) => {
		await tick();
		[...section!.querySelectorAll<HTMLElement>(selector)].at(-1)?.focus();
	};
	function add() {
		rows.push({ target: free[0]!.id, moment: "published" });
		return focus("[data-target] > :first-child select");
	}
	function remove(index: number) {
		rows.splice(index, 1);
		return focus("[data-add-target]");
	}

	async function save(): Promise<boolean> {
		outcome = undefined;
		try {
			const answer = await actions.saveTypeSettings({
				typeId,
				targets: $state.snapshot(rows),
			});
			outcome = answer.saved ? "saved" : "refused";
			if (answer.saved) missing = answer.missing;
		} catch {
			outcome = "failed";
		}
		return outcome === "saved";
	}

	async function sendEarlier() {
		if (!(await requestConfirmation(confirmEarlier, undefined))) return;
		earlier = undefined;
		try {
			await actions.sendEarlier({ typeId });
			missing = 0;
			earlier = "sent";
		} catch {
			earlier = "failed";
		}
	}

	// Registered only once the settings have loaded: saving earlier would overwrite them with nothing.
	$effect(() => (phase === "ready" ? registerSave(save) : undefined));
</script>

{#snippet confirmEarlier({
	confirm,
	abort,
}: Parameters<ConfirmationSnippet<undefined>>[0])}
	<ConfirmDialog
		title={m.earlier_title({ count: missing })}
		confirmLabel={m.earlier_confirm()}
		onconfirm={confirm}
		onabort={abort}
	>
		<P>{m.earlier_body()}</P>
	</ConfirmDialog>
{/snippet}

{#if phase !== undefined}
	<fieldset class="space-y-2" bind:this={section}>
		<legend class="font-medium">{m.title()}</legend>
		{#if phase === "failed"}
			<Alert kind="danger">{m.type_failed()}</Alert>
		{:else if phase === "loading"}
			<P role="status">{m.type_loading()}</P>
		{:else if offered.choices.length === 0}
			<P>{m.type_none()}</P>
		{:else}
			<P class="text-sm text-muted">{m.type_hint()}</P>
			{#each rows as row, index (index)}
				{const number = $derived(index + 1)}
				<div
					class="flex flex-wrap items-end gap-2 rounded border border-border p-2"
					data-target
				>
					<Field label={m.type_target({ number })}>
						<Select bind:value={row.target}>
							{#each offered.choices as { id, name } (id)}
								<!-- Spread: Svelte would add a fallback for an empty value that never occurs. -->
								<option
									{...{ value: id }}
									disabled={id !== row.target && !isFree(id)}
								>
									{name}
								</option>
							{/each}
						</Select>
					</Field>
					<Field label={m.type_moment({ number })}>
						<Select bind:value={row.moment}>
							{#each offered.moments as moment (moment)}
								<option {...{ value: moment }}>{momentText(moment)}</option>
							{/each}
						</Select>
					</Field>
					<Button type="button" color="secondary" onclick={() => remove(index)}>
						{m.type_remove({ number })}
					</Button>
				</div>
			{/each}
			{#if getsInternal}
				<Alert kind="warning">{m.type_complete()}</Alert>
			{/if}
			{#if free.length > 0}
				<Button type="button" color="secondary" data-add-target onclick={add}>
					{m.type_add()}
				</Button>
			{/if}
			{#if missing > 0}
				<P>{m.earlier_intro({ count: missing })}</P>
				<Button type="button" color="secondary" onclick={sendEarlier}>
					{m.earlier_button()}
				</Button>
			{/if}
			<div aria-live="polite">
				{#if earlier === "sent"}
					<P>{m.earlier_done()}</P>
				{:else if earlier === "failed"}
					<Alert kind="danger">{m.earlier_failed()}</Alert>
				{/if}
				{#if outcome === "saved"}
					<P>{m.type_saved()}</P>
				{:else if outcome === "refused"}
					<Alert kind="danger">{m.type_not_saved()}</Alert>
				{:else if outcome === "failed"}
					<Alert kind="danger">{m.type_save_failed()}</Alert>
				{/if}
			</div>
		{/if}
	</fieldset>
{/if}
