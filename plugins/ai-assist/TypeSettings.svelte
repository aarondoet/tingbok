<!--
	The section of the meeting type form that says which AI services may be used, and for what. Everything is off until
	somebody chooses. It sits inside the core form, so it registers its save with the form, which calls it after the
	type itself was saved. Needs JavaScript, and shows nothing without it.
-->
<script lang="ts">
	import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Checkbox,
		Field,
		P,
		Select,
		Textarea,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";
	import { INSTRUCTIONS_MAX } from "./types.ts";

	const { typeId, registerSave }: TypeFormSectionProps = $props();

	const actions = usePluginActions("tingbok:ai-assist");
	type Stored = Awaited<ReturnType<typeof actions.typeSettings>>;

	let phase = $state<"loading" | "failed" | "ready">();
	let outcome = $state<"saved" | "refused" | "failed">();
	let services = $state.raw<Stored["services"]>([]);
	let hasNotice = $state(true);
	const form = $state({
		textService: "",
		textInternal: false,
		speechService: "",
		instructions: "",
	});

	const writer = $derived(services.find(({ id }) => id === form.textService));
	const listener = $derived(
		services.find(({ id }) => id === form.speechService),
	);
	const mayGetInternal = $derived(writer?.allowsInternal === true);

	onMount(async () => {
		phase = "loading";
		try {
			const stored = await actions.typeSettings({ typeId });
			({ services, hasNotice } = stored);
			form.textService = stored.textService;
			form.textInternal = stored.textInternal;
			form.speechService = stored.speechService;
			form.instructions = stored.instructions;
			phase = "ready";
		} catch {
			phase = "failed";
		}
	});

	async function save(): Promise<boolean> {
		outcome = undefined;
		try {
			const { saved } = await actions.saveTypeSettings({
				typeId,
				...$state.snapshot(form),
				// What was allowed for one service does not hold for another one.
				textInternal: form.textInternal && mayGetInternal,
			});
			outcome = saved ? "saved" : "refused";
		} catch {
			outcome = "failed";
		}
		return outcome === "saved";
	}

	// Registered only once the settings have loaded: saving earlier would overwrite them with nothing. Without a notice
	// they cannot be read, so they are left as they are.
	$effect(() =>
		phase === "ready" && hasNotice ? registerSave(save) : undefined,
	);
</script>

{#if phase !== undefined}
	<fieldset class="space-y-2">
		<legend class="font-medium">{m.title()}</legend>
		{#if phase === "failed"}
			<Alert kind="danger">{m.type_failed()}</Alert>
		{:else if phase === "loading"}
			<P role="status">{m.type_loading()}</P>
		{:else if services.length === 0 || !hasNotice}
			<P>{m.type_none()}</P>
		{:else}
			<P class="text-sm text-muted">{m.type_hint()}</P>
			<Field label={m.type_text()} hint={m.type_text_hint()}>
				<Select
					bind:value={form.textService}
					onchange={() => (form.textInternal = false)}
				>
					<option value="">{m.type_off()}</option>
					{#each services.filter(({ writes }) => writes) as { id, name } (id)}
						<!-- Spread: Svelte would add a fallback for an empty value that never occurs. -->
						<option {...{ value: id }}>{name}</option>
					{/each}
				</Select>
			</Field>
			{#if writer !== undefined}
				{#if mayGetInternal}
					<div>
						<Checkbox
							bind:checked={form.textInternal}
							aria-describedby="ai-type-internal"
						>
							{m.type_internal()}
						</Checkbox>
						<p id="ai-type-internal" class="text-xs text-muted">
							{m.type_internal_hint({ name: writer.name })}
						</p>
					</div>
				{:else}
					<P class="text-sm text-muted">
						{m.type_public_only({ name: writer.name })}
					</P>
				{/if}
				<Field label={m.type_instructions()} hint={m.type_instructions_hint()}>
					<Textarea
						bind:value={form.instructions}
						rows={3}
						maxlength={INSTRUCTIONS_MAX}
					/>
				</Field>
			{/if}
			<Field label={m.type_speech()} hint={m.type_speech_hint()}>
				<Select bind:value={form.speechService}>
					<option value="">{m.type_off()}</option>
					{#each services.filter(({ hears }) => hears) as { id, name } (id)}
						<option {...{ value: id }}>{name}</option>
					{/each}
				</Select>
			</Field>
			{#if listener !== undefined}
				<Alert kind="warning">
					{m.type_speech_warning({ name: listener.name })}
				</Alert>
			{/if}
			<div aria-live="polite">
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
