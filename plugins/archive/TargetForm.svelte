<!--
	A new target, or a change of one. The stored password is never shown: an empty field keeps it, as long as the service
	and the address stay the same.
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
		correctionText,
		kindText,
		problemText,
		type TargetProblem,
		versionText,
	} from "./labels.ts";
	import {
		ADDRESS_MAX,
		type Correction,
		CORRECTIONS,
		FILE_DEFAULT,
		FOLDER_DEFAULT,
		type Kind,
		KINDS,
		NAME_MAX,
		PATTERN_MAX,
		SECRET_MAX,
		TAGS_MAX,
		type Version,
		VERSIONS,
	} from "./types.ts";

	type Props = {
		/** Absent for a new target. */
		target?:
			| {
					id: string;
					name: string;
					kind: Kind;
					address: string;
					login: string;
					version: Version;
					correction: Correction;
					folder: string;
					file: string;
					tags: string[];
					correspondent: string;
					documentType: string;
			  }
			| undefined;
		onsaved: () => Promise<void>;
		oncancel: () => void;
	};
	const { target, onsaved, oncancel }: Props = $props();

	const actions = usePluginActions("tingbok:archive");

	// The form is made anew for each target, so it starts from what it is given.
	// svelte-ignore state_referenced_locally
	const form = $state({
		name: target?.name ?? "",
		kind: target?.kind ?? KINDS[0],
		address: target?.address ?? "",
		login: target?.login ?? "",
		secret: "",
		version: target?.version ?? VERSIONS[0],
		correction: target?.correction ?? CORRECTIONS[0],
		folder: target?.folder ?? FOLDER_DEFAULT,
		file: target?.file ?? FILE_DEFAULT,
		tags: target?.tags.join(", ") ?? "",
		correspondent: target?.correspondent ?? "",
		documentType: target?.documentType ?? "",
	});
	let problem = $state<TargetProblem | "failed">();
	let saving = $state(false);
	const isWebdav = $derived(form.kind === "webdav");
	const keepsSecret = $derived(
		form.kind === target?.kind && form.address === target.address,
	);

	const errorAt = (...problems: TargetProblem[]) =>
		problems
			.map((code) => (problem === code ? problemText(code) : ""))
			.join("") || undefined;

	async function save(event: SubmitEvent) {
		event.preventDefault();
		problem = undefined;
		saving = true;
		try {
			const answer = await actions.saveTarget({
				...form,
				tags: form.tags.split(",").slice(0, TAGS_MAX),
				...(target === undefined ? {} : { id: target.id }),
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
	aria-labelledby="archive-target-form"
	onsubmit={save}
	novalidate
>
	<Heading level={3} id="archive-target-form">
		{target === undefined ? m.form_new() : m.form_change({ name: target.name })}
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
		hint={isWebdav ? m.field_address_webdav() : m.field_address_paperless()}
		error={errorAt("address")}
	>
		<Input
			type="url"
			bind:value={form.address}
			maxlength={ADDRESS_MAX}
			autocomplete="off"
		/>
	</Field>
	{#if isWebdav}
		<Field label={m.field_login()}>
			<Input bind:value={form.login} maxlength={NAME_MAX} autocomplete="off" />
		</Field>
	{/if}
	<Field
		label={isWebdav ? m.field_password() : m.field_token()}
		hint={keepsSecret ? m.field_secret_stored() : m.field_secret_hint()}
		error={errorAt("secret")}
	>
		<Input
			type="password"
			bind:value={form.secret}
			maxlength={SECRET_MAX}
			autocomplete="new-password"
		/>
	</Field>
	<Field
		label={m.field_version()}
		hint={form.version === "complete" ? m.field_version_warning() : undefined}
	>
		<Select bind:value={form.version}>
			{#each VERSIONS as version (version)}
				<option {...{ value: version }}>{versionText(version)}</option>
			{/each}
		</Select>
	</Field>
	<Field
		label={m.field_correction()}
		hint={isWebdav
			? m.field_correction_webdav()
			: m.field_correction_paperless()}
	>
		<Select bind:value={form.correction}>
			{#each CORRECTIONS as correction (correction)}
				<option {...{ value: correction }}>{correctionText(correction)}</option>
			{/each}
		</Select>
	</Field>
	{#if isWebdav}
		<Field label={m.field_folder()} hint={m.field_folder_hint()}>
			<Input
				bind:value={form.folder}
				maxlength={PATTERN_MAX}
				autocomplete="off"
			/>
		</Field>
	{/if}
	<Field
		label={isWebdav ? m.field_file() : m.field_title()}
		hint={m.field_pattern_hint({
			names: "{type}, {year}, {month}, {date}, {protocol}",
		})}
		error={errorAt("pattern")}
	>
		<Input bind:value={form.file} maxlength={PATTERN_MAX} autocomplete="off" />
	</Field>
	{#if !isWebdav}
		<Field label={m.field_tags()} hint={m.field_tags_hint()}>
			<Input bind:value={form.tags} autocomplete="off" />
		</Field>
		<Field label={m.field_correspondent()}>
			<Input
				bind:value={form.correspondent}
				maxlength={NAME_MAX}
				autocomplete="off"
			/>
		</Field>
		<Field label={m.field_document_type()}>
			<Input
				bind:value={form.documentType}
				maxlength={NAME_MAX}
				autocomplete="off"
			/>
		</Field>
	{/if}
	{#if problem === "failed"}
		<Alert kind="danger"><p role="alert">{m.target_save_failed()}</p></Alert>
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
