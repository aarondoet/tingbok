<!--
	The plugin's section of the meeting type form: the people group of the expected members, the proxies one attendee
	may hold and the quorum. It sits inside the core form, so it has no form of its own and no named field, and
	registers its save with the form, which calls it after the type itself was saved. Needs JavaScript, and shows
	nothing without it.
-->
<script lang="ts">
	import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
	import {
		usePluginAccess,
		usePluginActions,
	} from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Checkbox,
		type ComboboxOption,
		Field,
		Input,
		P,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";
	import type { Problem, TypeForm } from "./type-form.ts";

	const { typeId, registerSave }: TypeFormSectionProps = $props();

	const actions = usePluginActions("builtin:attendance");
	const people = usePluginActions("builtin:people");
	const access = usePluginAccess();
	const GroupPicker = $derived(access.get("builtin:people")?.GroupPicker);

	let phase = $state<"loading" | "failed" | "ready" | undefined>();
	let outcome = $state<"saved" | "refused" | "failed" | undefined>();
	let problem = $state<Problem | undefined>();
	let group = $state<ComboboxOption | undefined>();
	const form = $state<Omit<TypeForm, "expectedGroup">>({
		maxProxies: "",
		quorumMin: "",
		quorumNum: "",
		quorumDen: "",
		quorumStrict: false,
		quorumWeighted: false,
	});
	const share = $derived(form.quorumNum !== "" || form.quorumDen !== "");

	/** The chosen group's name, or a plain word for one the person cannot read. */
	const groupName = async (groupId: string) => {
		const groups = await people.listGroups({}).catch(() => []);
		return (
			groups.find((entry) => entry.groupId === groupId)?.displayName ??
			m.type_group_chosen()
		);
	};

	onMount(async () => {
		phase = "loading";
		try {
			const { expectedGroup, ...stored } = await actions.typeSettings({
				typeId,
			});
			Object.assign(form, stored);
			if (expectedGroup !== "") {
				group = { value: expectedGroup, label: await groupName(expectedGroup) };
			}
			phase = "ready";
		} catch {
			phase = "failed";
		}
	});

	/** Saves the section; reports whether it was saved. Called by the form after the type was saved. */
	async function save(): Promise<boolean> {
		outcome = undefined;
		problem = undefined;
		try {
			({ problem } = await actions.saveTypeSettings({
				typeId,
				expectedGroup: group?.value ?? "",
				...form,
			}));
			outcome = problem === undefined ? "saved" : "refused";
		} catch {
			outcome = "failed";
		}
		return outcome === "saved";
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
			<Alert kind="danger">{m.type_settings_load_failed()}</Alert>
		{:else if phase === "loading"}
			<P role="status">{m.type_settings_loading()}</P>
		{:else}
			{#if GroupPicker}
				<Field
					label={m.setting_expected_group()}
					hint={m.type_expected_group_hint()}
				>
					<GroupPicker bind:selected={group} />
				</Field>
			{/if}
			<Field
				label={m.setting_max_proxies()}
				hint={m.setting_max_proxies_hint()}
				error={errorOf("max-proxies", m.type_max_proxies_invalid)}
			>
				<Input
					bind:value={form.maxProxies}
					inputmode="numeric"
					maxlength={6}
					class="w-20"
				/>
			</Field>
			<fieldset class="space-y-2">
				<legend class="text-sm font-medium">{m.setting_quorum()}</legend>
				<P class="text-sm text-muted">{m.setting_quorum_hint()}</P>
				<Field
					label={m.setting_quorum_min()}
					error={errorOf("quorum-min", m.type_quorum_min_invalid)}
				>
					<Input
						bind:value={form.quorumMin}
						inputmode="numeric"
						maxlength={6}
						class="w-20"
					/>
				</Field>
				<div class="flex flex-wrap items-start gap-2">
					<Field
						label={m.setting_quorum_num()}
						error={errorOf("quorum-share", m.type_quorum_share_invalid)}
					>
						<Input
							bind:value={form.quorumNum}
							inputmode="numeric"
							maxlength={6}
							class="w-20"
						/>
					</Field>
					<Field label={m.setting_quorum_den()}>
						<Input
							bind:value={form.quorumDen}
							inputmode="numeric"
							maxlength={6}
							class="w-20"
						/>
					</Field>
				</div>
				{#if share}
					<div class="flex flex-col gap-1">
						<Checkbox bind:checked={form.quorumStrict}>
							{m.setting_quorum_strict()}
						</Checkbox>
						<Checkbox bind:checked={form.quorumWeighted}>
							{m.setting_quorum_weighted()}
						</Checkbox>
					</div>
					{#if group === undefined}
						<P role="note">{m.type_quorum_needs_group()}</P>
					{/if}
				{/if}
			</fieldset>
			{#if outcome === "saved"}
				<P role="status">{m.type_settings_saved()}</P>
			{:else if outcome === "refused"}
				<Alert kind="danger">{m.type_settings_not_saved()}</Alert>
			{:else if outcome === "failed"}
				<Alert kind="danger">{m.type_settings_save_failed()}</Alert>
			{/if}
		{/if}
	</fieldset>
{/if}
