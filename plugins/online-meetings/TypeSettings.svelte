<!--
	The section of the meeting type form that chooses the video server of the type. It sits inside the core form, so
	it registers its save with the form, which calls it after the type itself was saved. Needs JavaScript, and shows
	nothing without it. A stored secret is never shown: an empty field keeps it.
-->
<script lang="ts">
	import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Field, Input, P, Select } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";
	import type { Problem } from "./type-settings.ts";

	const { typeId, registerSave }: TypeFormSectionProps = $props();

	const actions = usePluginActions("tingbok:online-meetings");
	type Stored = Awaited<ReturnType<typeof actions.typeSettings>>;

	let phase = $state<"loading" | "failed" | "ready" | undefined>();
	let outcome = $state<"saved" | "failed" | "refused" | undefined>();
	let problem = $state<Problem | undefined>();
	const form = $state({
		provider: "none" as Stored["provider"],
		openMinutes: "",
		jitsiUrl: "",
		jitsiAppId: "",
		jitsiSecret: "",
		bbbUrl: "",
		bbbSecret: "",
	});
	let stored = $state({ jitsi: false, bbb: false });
	/** What other plugins offer; the chosen one may be missing, when its plugin is off. */
	let services = $state.raw<Stored["services"]>([]);
	const OWN = ["none", "jitsi", "bigbluebutton"];
	const isMissing = $derived(
		![...OWN, ...services.map(({ key }) => key)].includes(form.provider),
	);

	/** Takes over what is stored; the secrets stay on the server, so their fields are empty. */
	function show(found: Stored) {
		const { jitsiSecretStored, bbbSecretStored, openMinutes, ...others } =
			found;
		const { services: offered, ...rest } = others;
		services = offered;
		Object.assign(form, rest, {
			openMinutes: String(openMinutes),
			jitsiSecret: "",
			bbbSecret: "",
		});
		stored = { jitsi: jitsiSecretStored, bbb: bbbSecretStored };
	}

	onMount(async () => {
		phase = "loading";
		try {
			show(await actions.typeSettings({ typeId }));
			phase = "ready";
		} catch {
			phase = "failed";
		}
	});

	async function save(): Promise<boolean> {
		outcome = undefined;
		problem = undefined;
		try {
			// An empty number is no number: the server names the field.
			const openMinutes = Number.parseFloat(String(form.openMinutes));
			const answer = await actions.saveTypeSettings({
				...form,
				typeId,
				openMinutes: Number.isNaN(openMinutes) ? -1 : openMinutes,
			});
			problem = answer.problem;
			if (problem !== undefined) {
				outcome = "refused";
				return false;
			}
			show(await actions.typeSettings({ typeId }));
			outcome = "saved";
			return true;
		} catch {
			outcome = "failed";
			return false;
		}
	}

	// Registered only once the settings have loaded: saving earlier would overwrite them with blanks.
	$effect(() => (phase === "ready" ? registerSave(save) : undefined));

	const errorOf = (name: Problem, text: () => string) =>
		problem === name ? text() : undefined;
</script>

{#if phase !== undefined}
	<fieldset class="space-y-2">
		<legend class="font-medium">{m.title()}</legend>
		{#if phase === "failed"}
			<Alert kind="danger">{m.settings_load_failed()}</Alert>
		{:else if phase === "loading"}
			<P role="status">{m.settings_loading()}</P>
		{:else}
			<Field
				label={m.provider()}
				error={errorOf("provider", m.problem_provider)}
			>
				<Select bind:value={form.provider}>
					<option value="none">{m.provider_none()}</option>
					<option value="jitsi">{m.provider_jitsi()}</option>
					<option value="bigbluebutton">{m.provider_bigbluebutton()}</option>
					{#each services as { key, label } (key)}
						<!-- Spread: Svelte would add a fallback for an empty value that never occurs. -->
						<option {...{ value: key }}>{label}</option>
					{/each}
					{#if isMissing}
						<option {...{ value: form.provider }}>
							{m.provider_missing({ provider: form.provider })}
						</option>
					{/if}
				</Select>
			</Field>
			{#if form.provider !== "none"}
				<Field
					label={m.open_minutes()}
					hint={m.open_minutes_hint()}
					error={errorOf("open-minutes", m.problem_open_minutes)}
				>
					<Input
						type="number"
						min={0}
						max={1440}
						bind:value={form.openMinutes}
					/>
				</Field>
			{/if}
			{#if form.provider === "jitsi"}
				<Field
					label={m.jitsi_url()}
					hint={m.jitsi_url_hint()}
					error={errorOf("jitsi-url", m.problem_jitsi_url)}
				>
					<Input type="url" bind:value={form.jitsiUrl} />
				</Field>
				<Field label={m.jitsi_app_id()} hint={m.jitsi_app_id_hint()}>
					<Input autocomplete="off" bind:value={form.jitsiAppId} />
				</Field>
				<Field
					label={m.jitsi_secret()}
					hint={stored.jitsi ? m.secret_stored() : undefined}
					error={errorOf("jitsi-secret", m.problem_jitsi_secret)}
				>
					<Input
						type="password"
						autocomplete="new-password"
						bind:value={form.jitsiSecret}
					/>
				</Field>
			{:else if form.provider === "bigbluebutton"}
				<Field
					label={m.bbb_url()}
					hint={m.bbb_url_hint()}
					error={errorOf("bbb-url", m.problem_bbb_url)}
				>
					<Input type="url" bind:value={form.bbbUrl} />
				</Field>
				<Field
					label={m.bbb_secret()}
					hint={stored.bbb ? m.secret_stored() : undefined}
					error={errorOf("bbb-secret", m.problem_bbb_secret)}
				>
					<Input
						type="password"
						autocomplete="new-password"
						bind:value={form.bbbSecret}
					/>
				</Field>
			{/if}
			{#if outcome === "saved"}
				<P role="status">{m.settings_saved()}</P>
			{:else if outcome === "refused"}
				<Alert kind="danger">{m.settings_not_saved()}</Alert>
			{:else if outcome === "failed"}
				<Alert kind="danger">{m.settings_save_failed()}</Alert>
			{/if}
		{/if}
	</fieldset>
{/if}
