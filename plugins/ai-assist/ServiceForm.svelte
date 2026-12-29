<!--
	A new service, or a change of one. The stored key is never shown: an empty field keeps it, as long as the address
	stays the same.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Checkbox,
		Field,
		Heading,
		Input,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import { problemText, type ServiceProblem } from "./labels.ts";
	import { ADDRESS_MAX, MODEL_MAX, NAME_MAX, SECRET_MAX } from "./types.ts";

	type Props = {
		/** Absent for a new service. */
		service?:
			| {
					id: string;
					name: string;
					address: string;
					hasSecret: boolean;
					textModel: string;
					speechModel: string;
					allowsInternal: boolean;
			  }
			| undefined;
		onsaved: () => Promise<void>;
		oncancel: () => void;
	};
	const { service, onsaved, oncancel }: Props = $props();

	const actions = usePluginActions("tingbok:ai-assist");

	// The form is made anew for each service, so it starts from what it is given.
	// svelte-ignore state_referenced_locally
	const form = $state({
		name: service?.name ?? "",
		address: service?.address ?? "",
		secret: "",
		dropSecret: false,
		textModel: service?.textModel ?? "",
		speechModel: service?.speechModel ?? "",
		allowsInternal: service?.allowsInternal ?? false,
	});
	let problem = $state<ServiceProblem | "failed">();
	let saving = $state(false);
	const moves = $derived(
		service !== undefined && form.address.trim() !== service.address,
	);

	const errorAt = (...problems: ServiceProblem[]) =>
		problems
			.map((code) => (problem === code ? problemText(code) : ""))
			.join("") || undefined;

	async function save(event: SubmitEvent) {
		event.preventDefault();
		problem = undefined;
		saving = true;
		try {
			const answer = await actions.saveService({
				...form,
				...(service === undefined ? {} : { id: service.id }),
			});
			problem = answer.problem;
			if (problem === undefined) await onsaved();
		} catch {
			problem = "failed";
		} finally {
			saving = false;
		}
	}
</script>

<form
	class="max-w-xl space-y-2 rounded border border-border p-2"
	aria-labelledby="ai-service-form"
	onsubmit={save}
	novalidate
>
	<Heading level={3} id="ai-service-form">
		{service === undefined
			? m.form_new()
			: m.form_change({ name: service.name })}
	</Heading>
	<Field
		label={m.field_name()}
		hint={m.field_name_hint()}
		error={errorAt("name", "name-taken")}
	>
		<Input bind:value={form.name} maxlength={NAME_MAX} autocomplete="off" />
	</Field>
	<Field
		label={m.field_address()}
		hint={moves ? m.field_address_moves() : m.field_address_hint()}
		error={errorAt("address")}
	>
		<Input
			type="url"
			bind:value={form.address}
			maxlength={ADDRESS_MAX}
			autocomplete="off"
		/>
	</Field>
	<Field
		label={m.field_key()}
		hint={service?.hasSecret && !moves
			? m.field_key_stored()
			: m.field_key_hint()}
		error={errorAt("secret")}
	>
		<Input
			type="password"
			bind:value={form.secret}
			maxlength={SECRET_MAX}
			autocomplete="new-password"
		/>
	</Field>
	{#if service?.hasSecret && form.secret === ""}
		<Checkbox bind:checked={form.dropSecret}>{m.field_key_drop()}</Checkbox>
	{/if}
	<Field
		label={m.field_text_model()}
		hint={m.field_text_model_hint()}
		error={errorAt("model")}
	>
		<Input
			bind:value={form.textModel}
			maxlength={MODEL_MAX}
			autocomplete="off"
		/>
	</Field>
	<Field label={m.field_speech_model()} hint={m.field_speech_model_hint()}>
		<Input
			bind:value={form.speechModel}
			maxlength={MODEL_MAX}
			autocomplete="off"
		/>
	</Field>
	<div>
		<Checkbox
			bind:checked={form.allowsInternal}
			aria-describedby="ai-service-internal"
		>
			{m.field_internal()}
		</Checkbox>
		<p id="ai-service-internal" class="text-xs text-muted">
			{m.field_internal_hint()}
		</p>
	</div>
	{#if problem === "failed"}
		<Alert kind="danger"><p role="alert">{m.service_save_failed()}</p></Alert>
	{:else if problem === "gone" || problem === "too-many"}
		<Alert kind="danger"><p role="alert">{problemText(problem)}</p></Alert>
	{/if}
	<div class="flex flex-wrap gap-2">
		<Button type="submit" disabled={saving}>{m.save()}</Button>
		<Button type="button" color="secondary" onclick={oncancel}>
			{m.cancel()}
		</Button>
	</div>
</form>
