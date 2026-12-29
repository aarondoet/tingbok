<!--
	The section of the meeting type form that says which roles sign the protocols of the type. It sits inside the core
	form, so it registers its save with the form, which calls it after the type itself was saved. Needs JavaScript, and
	shows nothing without it.
-->
<script lang="ts">
	import type { TypeFormSectionProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		Alert,
		Button,
		Checkbox,
		Field,
		Input,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount, tick } from "svelte";
	import { m } from "./i18n.gen.js";
	import { certificatesText, levelText, settingsProblem } from "./labels.ts";
	import {
		DAYS_MAX,
		type Level,
		LEVELS,
		NAME_MAX,
		type Role,
		ROLES_MAX,
	} from "./types.ts";

	const { typeId, registerSave }: TypeFormSectionProps = $props();

	const actions = usePluginActions("tingbok:signatures");
	type Stored = Awaited<ReturnType<typeof actions.typeSettings>>;

	let phase = $state<"loading" | "failed" | "ready">();
	let isSaved = $state(false);
	let problem = $state("");
	let offered =
		$state.raw<Pick<Stored, "groups" | "approvals" | "certificates">>();
	/** The level a meeting type has already can always be saved again. */
	let storedLevel = $state<Level>();
	let roles = $state<Role[]>([]);
	let level = $state<Level>(LEVELS[0]);
	let needsApproval = $state(true);
	let remindDays = $state(0);
	let section = $state<HTMLFieldSetElement>();

	onMount(async () => {
		phase = "loading";
		try {
			const stored = await actions.typeSettings({ typeId });
			offered = stored;
			({ roles, level, needsApproval, remindDays } = stored);
			storedLevel = level;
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
		roles.push({
			id: crypto.randomUUID(),
			name: "",
			groupId: offered!.groups[0]!.id,
		});
		return focus("[data-role] input");
	}
	function remove(index: number) {
		roles.splice(index, 1);
		return focus("[data-add-role]");
	}

	async function save(): Promise<boolean> {
		isSaved = false;
		problem = "";
		try {
			const answer = await actions.saveTypeSettings({
				typeId,
				roles: $state.snapshot(roles),
				level,
				needsApproval,
				remindDays: Number(remindDays),
			});
			if (answer.problem === undefined) isSaved = true;
			else problem = settingsProblem(answer.problem);
		} catch {
			problem = m.type_save_failed();
		}
		return isSaved;
	}

	// Registered only once the settings have loaded: saving earlier would overwrite them with nothing.
	$effect(() => (phase === "ready" ? registerSave(save) : undefined));
</script>

{#if phase !== undefined}
	<fieldset class="space-y-2" bind:this={section}>
		<legend class="font-medium">{m.title()}</legend>
		{#if phase === "failed"}
			<Alert kind="danger">{m.type_failed()}</Alert>
		{:else if offered === undefined}
			<P role="status">{m.type_loading()}</P>
		{:else}
			<P class="text-sm text-muted">{m.type_intro()}</P>
			{#if offered.groups.length === 0}
				<P>{m.type_no_groups()}</P>
			{/if}
			{#each roles as role, index (role.id)}
				{const number = $derived(index + 1)}
				<div class="space-y-1 rounded border border-border p-2" data-role>
					<Field
						label={m.type_role_name({ number })}
						hint={m.type_role_name_hint()}
						required
					>
						<Input bind:value={role.name} maxlength={NAME_MAX} />
					</Field>
					<Field
						label={m.type_role_group({ number })}
						hint={m.type_role_group_hint()}
						required
					>
						<Select bind:value={role.groupId}>
							{#each offered.groups as { id, name } (id)}
								<!-- Spread: Svelte would add a fallback for an empty value that never occurs. -->
								<option {...{ value: id }}>{name}</option>
							{/each}
						</Select>
					</Field>
					<Button type="button" color="secondary" onclick={() => remove(index)}>
						{m.type_role_remove({ number })}
					</Button>
				</div>
			{/each}
			{#if offered.groups.length > 0 && roles.length < ROLES_MAX}
				<Button type="button" color="secondary" data-add-role onclick={add}>
					{m.type_role_add()}
				</Button>
			{/if}
			{#if roles.length > 0}
				<P class="text-sm text-muted">{m.type_public()}</P>
				<Field label={m.type_level()} hint={m.type_level_hint()} required>
					<Select bind:value={level}>
						{#each LEVELS as id (id)}
							<option
								{...{ value: id }}
								disabled={id === "advanced" &&
									id !== storedLevel &&
									offered.certificates.state !== "ready"}
							>
								{levelText(id)}
							</option>
						{/each}
					</Select>
				</Field>
				{#if offered.certificates.state !== "ready"}
					<P class="text-sm text-muted">
						{certificatesText(offered.certificates.state)}
					</P>
				{:else if level === "advanced"}
					<P class="text-sm text-muted">
						{m.type_certificates_until({
							date: Temporal.PlainDate.from(offered.certificates.until!),
						})}
					</P>
				{/if}
				{#if offered.approvals}
					<Checkbox bind:checked={needsApproval}>{m.type_approval()}</Checkbox>
				{/if}
				<Field label={m.type_remind()} hint={m.type_remind_hint()} required>
					<Input type="number" min={0} max={DAYS_MAX} bind:value={remindDays} />
				</Field>
			{/if}
			<P class="text-sm text-muted">{m.type_scope()}</P>
			<div aria-live="polite">
				{#if isSaved}
					<P>{m.type_saved()}</P>
				{:else if problem !== ""}
					<Alert kind="danger">{problem}</Alert>
				{/if}
			</div>
		{/if}
	</fieldset>
{/if}
