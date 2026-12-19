<!--
	The plugin's section of the meeting type form: the default category, whether the majority placeholder may
	be used and the people group proposers are limited to. It sits inside the core form, so it has no form of
	its own and no named field. It registers its save with the form, which saves it with the type's Save
	button, after the type itself. Needs JavaScript, and shows nothing without it: the core form works on its own.
-->
<script lang="ts">
	import {
		usePluginAccess,
		usePluginActions,
	} from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Checkbox,
		type ComboboxOption,
		Field,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";

	const { typeId, registerSave }: TypeFormSectionProps = $props();

	const actions = usePluginActions("builtin:motions");
	const people = usePluginActions("builtin:people");
	const access = usePluginAccess();
	const GroupPicker = $derived(access.get("builtin:people")?.GroupPicker);
	type Answer = Awaited<ReturnType<typeof actions.typeSettings>>;

	let answer = $state.raw<Answer | undefined>();
	let failed = $state(false);
	let outcome = $state<"saved" | "failed" | "unknown" | undefined>();
	let mounted = $state(false);
	let defaultCategory = $state("");
	let allowMajorityPlaceholder = $state(false);
	let group = $state<ComboboxOption | undefined>();

	/** The chosen group's name, or a plain word for one the person cannot read. */
	const groupName = async (groupId: string) => {
		const groups = await people.listGroups({}).catch(() => []);
		return (
			groups.find((entry) => entry.groupId === groupId)?.displayName ??
			m.proposer_group_chosen()
		);
	};

	onMount(async () => {
		mounted = true;
		try {
			const found = await actions.typeSettings({ typeId });
			defaultCategory = found.defaultCategory ?? "";
			allowMajorityPlaceholder = found.allowMajorityPlaceholder;
			const groupId = found.proposerGroup?.groupId;
			if (groupId) {
				group = { value: groupId, label: await groupName(groupId) };
			}
			answer = found;
		} catch {
			failed = true;
		}
	});

	/** A default that no category has any more stays listed, so saving something else does not drop it. */
	const dangling = $derived(
		defaultCategory !== "" &&
			!answer?.categories.some((entry) => entry.key === defaultCategory),
	);

	/** Saves the section; reports whether it was saved. Called by the form after the type was saved. */
	async function save(): Promise<boolean> {
		outcome = undefined;
		try {
			const found = await actions.saveTypeSettings({
				typeId,
				defaultCategory,
				allowMajorityPlaceholder,
				proposerGroup: group?.value ?? "",
			});
			outcome = found.unknownCategory ? "unknown" : "saved";
			return true;
		} catch {
			outcome = "failed";
			return false;
		}
	}

	// Registered only once the settings have loaded: saving earlier would overwrite them with blanks.
	$effect(() => {
		if (answer === undefined || failed) return;
		return registerSave(save);
	});
</script>

{#if mounted}
	<fieldset class="space-y-2">
		<legend class="font-medium">{m.type_settings_title()}</legend>
		{#if failed}
			<Alert kind="danger">{m.failed()}</Alert>
		{:else if answer === undefined}
			<P role="status">{m.loading()}</P>
		{:else}
			<Field label={m.default_category()}>
				<Select bind:value={defaultCategory}>
					<option value="">{m.no_category()}</option>
					<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the data is typed and loaded once, so the null path never runs -->
					{#if dangling}
						<option value={defaultCategory}>{defaultCategory}</option>
					{/if}
					{#each answer.categories as category (category.key)}
						<option value={category.key}>{category.label}</option>
					{/each}
					<!-- v8 ignore stop -->
				</Select>
			</Field>
			<Checkbox bind:checked={allowMajorityPlaceholder}>
				{m.allow_majority()}
			</Checkbox>
			{#if GroupPicker && answer.people}
				<Field label={m.proposer_group()} hint={m.proposer_group_hint()}>
					<GroupPicker bind:selected={group} />
				</Field>
			{/if}
			{#if outcome === "saved"}
				<P role="status">{m.saved()}</P>
			{:else if outcome === "unknown"}
				<Alert kind="danger">{m.unknown_category()}</Alert>
			{:else if outcome === "failed"}
				<Alert kind="danger">{m.save_failed()}</Alert>
			{/if}
		{/if}
	</fieldset>
{/if}
