<!--
	The section of the meeting type form that chooses the channels of the type and what is announced in each. It sits
	inside the core form, so it registers its save with the form, which calls it after the type itself was saved.
	Needs JavaScript, and shows nothing without it.
-->
<script lang="ts">
	import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Checkbox,
		Field,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount, tick } from "svelte";
	import { m } from "./i18n.gen.js";
	import { occasionText } from "./labels.ts";
	import type { ChatEvent, Subscription } from "./types.ts";

	const { typeId, registerSave }: TypeFormSectionProps = $props();

	const actions = usePluginActions("tingbok:chat");
	type Stored = Awaited<ReturnType<typeof actions.typeSettings>>;

	let phase = $state<"loading" | "failed" | "ready">();
	let outcome = $state<"saved" | "refused" | "failed">();
	let offered = $state.raw<Pick<Stored, "choices" | "events">>({
		choices: [],
		events: [],
	});
	let rows = $state<Subscription[]>([]);
	let section = $state<HTMLFieldSetElement>();

	const isFree = (id: string) => !rows.some(({ channel }) => channel === id);
	const free = $derived(offered.choices.filter(({ id }) => isFree(id)));

	onMount(async () => {
		phase = "loading";
		try {
			const { channels, ...others } = await actions.typeSettings({ typeId });
			offered = others;
			rows = channels;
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
		rows.push({ channel: free[0]!.id, events: ["published"] });
		return focus("[data-channel] select");
	}
	function remove(index: number) {
		rows.splice(index, 1);
		return focus("[data-add-channel]");
	}
	function toggle(row: Subscription, event: ChatEvent, isOn: boolean) {
		row.events = isOn
			? [...row.events, event]
			: row.events.filter((entry) => entry !== event);
	}

	async function save(): Promise<boolean> {
		outcome = undefined;
		try {
			const { saved } = await actions.saveTypeSettings({
				typeId,
				channels: $state.snapshot(rows),
			});
			outcome = saved ? "saved" : "refused";
		} catch {
			outcome = "failed";
		}
		return outcome === "saved";
	}

	// Registered only once the settings have loaded: saving earlier would overwrite them with nothing.
	$effect(() => (phase === "ready" ? registerSave(save) : undefined));
</script>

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
				<div class="space-y-1 rounded border border-border p-2" data-channel>
					<div class="flex flex-wrap items-end gap-2">
						<Field label={m.type_channel({ number })}>
							<Select bind:value={row.channel}>
								{#each offered.choices as { id, name } (id)}
									<!-- Spread: Svelte would add a fallback for an empty value that never occurs. -->
									<option
										{...{ value: id }}
										disabled={id !== row.channel && !isFree(id)}
									>
										{name}
									</option>
								{/each}
							</Select>
						</Field>
						<Button
							type="button"
							color="secondary"
							onclick={() => remove(index)}
						>
							{m.type_remove({ number })}
						</Button>
					</div>
					<Field
						group
						label={m.type_events({ number })}
						hint={row.events.length === 0 ? m.type_no_events() : undefined}
					>
						{#each offered.events as event (event)}
							<Checkbox
								checked={row.events.includes(event)}
								onchange={({ currentTarget }) =>
									toggle(row, event, currentTarget.checked)}
							>
								{occasionText(event)}
							</Checkbox>
						{/each}
					</Field>
				</div>
			{/each}
			{#if free.length > 0}
				<Button type="button" color="secondary" data-add-channel onclick={add}>
					{m.type_add()}
				</Button>
			{/if}
			{#if outcome === "saved"}
				<P role="status">{m.type_saved()}</P>
			{:else if outcome === "refused"}
				<Alert kind="danger">{m.type_not_saved()}</Alert>
			{:else if outcome === "failed"}
				<Alert kind="danger">{m.type_save_failed()}</Alert>
			{/if}
		{/if}
	</fieldset>
{/if}
