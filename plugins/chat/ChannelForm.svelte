<!--
	A new channel, or a change of one. The stored address is never shown: an empty field keeps it, as long as the
	service stays the same.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Field,
		Heading,
		Input,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import {
		type ChannelProblem,
		kindText,
		languageName,
		problemText,
	} from "./labels.ts";
	import { ADDRESS_MAX, type Kind, KINDS, NAME_MAX, TAG_MAX } from "./types.ts";

	type Props = {
		/** Absent for a new channel. */
		channel?:
			| { id: string; name: string; kind: Kind; tag: string; locale: string }
			| undefined;
		languages: string[];
		onsaved: () => Promise<void>;
		oncancel: () => void;
	};
	const { channel, languages, onsaved, oncancel }: Props = $props();

	const actions = usePluginActions("tingbok:chat");

	/** A new channel starts in the language of the page. The form opens on a click, so there is a document. */
	const pageLanguage = () =>
		languages.find((tag) => tag === document.documentElement.lang);

	// The form is made anew for each channel, so it starts from what it is given.
	// svelte-ignore state_referenced_locally
	const form = $state({
		name: channel?.name ?? "",
		kind: channel?.kind ?? KINDS[0],
		address: "",
		tag: channel?.tag ?? "",
		locale: channel?.locale ?? pageLanguage() ?? languages[0]!,
	});
	let problem = $state<ChannelProblem | "failed">();
	let saving = $state(false);
	const keepsAddress = $derived(form.kind === channel?.kind);

	const errorAt = (...problems: ChannelProblem[]) =>
		problems
			.map((code) => (problem === code ? problemText(code) : ""))
			.join("") || undefined;

	async function save(event: SubmitEvent) {
		event.preventDefault();
		problem = undefined;
		saving = true;
		try {
			const answer = await actions.saveChannel({
				...form,
				...(channel === undefined ? {} : { id: channel.id }),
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
	aria-labelledby="chat-channel-form"
	onsubmit={save}
	novalidate
>
	<Heading level={3} id="chat-channel-form">
		{channel === undefined
			? m.form_new()
			: m.form_change({ name: channel.name })}
	</Heading>
	<Field
		label={m.field_name()}
		hint={m.field_name_hint()}
		error={errorAt("name", "name-taken")}
	>
		<Input bind:value={form.name} maxlength={NAME_MAX} autocomplete="off" />
	</Field>
	<Field label={m.field_kind()}>
		<Select bind:value={form.kind}>
			{#each KINDS as kind (kind)}
				<!-- Spread: Svelte would add a fallback for an empty value that never occurs. -->
				<option {...{ value: kind }}>{kindText(kind)}</option>
			{/each}
		</Select>
	</Field>
	<Field
		label={m.field_address()}
		hint={keepsAddress
			? m.field_address_stored()
			: form.kind === "slack"
				? m.field_address_slack()
				: m.field_address_apprise()}
		error={errorAt("address")}
	>
		<Input
			type="url"
			bind:value={form.address}
			maxlength={ADDRESS_MAX}
			autocomplete="off"
		/>
	</Field>
	{#if form.kind === "apprise"}
		<Field label={m.field_tag()} hint={m.field_tag_hint()}>
			<Input bind:value={form.tag} maxlength={TAG_MAX} autocomplete="off" />
		</Field>
	{/if}
	<Field label={m.field_locale()} error={errorAt("locale")}>
		<Select bind:value={form.locale}>
			{#each languages as tag (tag)}
				<option {...{ value: tag }} lang={tag}>{languageName(tag)}</option>
			{/each}
		</Select>
	</Field>
	{#if problem === "failed"}
		<Alert kind="danger"><p role="alert">{m.channel_save_failed()}</p></Alert>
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
