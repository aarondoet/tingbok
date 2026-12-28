<!--
	The attendance panel of a protocol, in its sidebar: the expected members of the meeting type as a
	checklist, the counts and the quorum at a time, the attendees with their arrival and departure times,
	weights and proxies, and the guests. Editors change the
	attendance; a reader of the internal parts sees it read-only, and other readers see no panel. Needs
	JavaScript.
-->
<script lang="ts">
	import type { ProtocolSidebarSlotProps } from "@tingbok/plugin-sdk";
	import {
		Slot,
		usePluginAccess,
		usePluginActions,
	} from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Badge,
		Button,
		Checkbox,
		type ComboboxOption,
		Field,
		Heading,
		Input,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import AttendeeRow from "./AttendeeRow.svelte";
	import QuorumStatus from "./QuorumStatus.svelte";
	import VoteRight from "./VoteRight.svelte";
	import { m } from "./i18n.gen.js";

	const {
		protocolId,
		canEdit,
		canReadInternal,
	}: Pick<
		ProtocolSidebarSlotProps,
		"protocolId" | "canEdit" | "canReadInternal"
	> = $props();

	const actions = usePluginActions("builtin:attendance");
	// The people plugin's picker, when it is running; without it the panel offers no person picker.
	const Picker = usePluginAccess().get("builtin:people")?.PersonPicker;
	type View = Awaited<ReturnType<typeof actions.listAttendance>>;

	/** The answers to the invitation of a planned meeting, beside the expected members. */
	const REPLY = {
		accepted: m.panel_reply_accepted,
		declined: m.panel_reply_declined,
		tentative: m.panel_reply_tentative,
		none: m.panel_reply_none,
	};

	let view = $state<View | undefined>(undefined);
	let failed = $state(false);
	let status = $state("");
	let chosen = $state<ComboboxOption[]>([]);
	let guestName = $state("");
	let guestNote = $state("");
	let version = $state(0);

	async function load(): Promise<void> {
		view = await actions.listAttendance({ protocolId });
		version += 1;
	}

	/** Runs one change, then reads the attendance again. A refused change is reported, not thrown. */
	async function change(run: () => Promise<unknown>): Promise<boolean> {
		try {
			await run();
			failed = false;
			status = m.panel_saved();
			await load();
			return true;
		} catch {
			failed = true;
			status = m.panel_failed();
			return false;
		}
	}

	onMount(() => {
		if (!canReadInternal) return;
		load().catch(() => {
			failed = true;
			status = m.panel_failed();
		});
	});

	const setPresent = (personId: string, present: boolean) =>
		change(() => actions.setPresent({ protocolId, personId, present }));

	/** The person a picker option names; group options and nothing chosen name none. */
	function personOf(option: ComboboxOption | undefined): string | undefined {
		const prefix = "person:";
		return option?.value.startsWith(prefix)
			? option.value.slice(prefix.length)
			: undefined;
	}

	/** The person the picker has chosen; the add button is offered only while there is one. */
	const chosenPerson = $derived(personOf(chosen[0]));

	async function addChosen(personId: string): Promise<void> {
		if (await setPresent(personId, true)) {
			chosen = [];
		}
	}

	async function addGuest(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const name = guestName.trim();
		const note = guestNote.trim();
		const added = await change(() =>
			actions.addGuest({
				protocolId,
				name,
				...(note === "" ? {} : { note }),
			}),
		);
		if (added) {
			guestName = "";
			guestNote = "";
		}
	}
</script>

{#if canReadInternal}
	<div class="flex flex-col gap-4">
		<Heading level={2}>{m.panel_title()}</Heading>
		{#if failed}
			<Alert kind="danger">{m.panel_failed()}</Alert>
		{/if}
		<p class="text-sm" role="status" aria-live="polite">{status}</p>

		{#if view === undefined}
			{#if !failed}<p class="text-sm">{m.panel_loading()}</p>{/if}
		{:else}
			<QuorumStatus {protocolId} now={view.now} {version} />

			{#if view.expected.length > 0}
				<Heading level={3}>{m.panel_expected()}</Heading>
				<ul class="flex flex-col gap-2">
					{#each view.expected as person (person.personId)}
						<li class="flex flex-wrap items-center gap-2">
							<Checkbox
								checked={person.present}
								disabled={!canEdit}
								onchange={(event) =>
									setPresent(person.personId, event.currentTarget.checked)}
							>
								{person.displayName}
							</Checkbox>
							{#if person.kind === "guest"}
								<Badge>{m.panel_guest()}</Badge>
							{/if}
							{#if person.invitation}
								<Badge>{REPLY[person.invitation]()}</Badge>
							{/if}
							<VoteRight vote={person.vote} />
						</li>
					{/each}
				</ul>
			{/if}

			<Heading level={3}>{m.panel_attendees()}</Heading>
			{#if view.entries.length === 0}
				<p class="text-sm">{m.panel_none()}</p>
			{:else}
				<ul class="flex flex-col gap-4">
					{#each view.entries as entry (entry.personId)}
						<li>
							<AttendeeRow
								{entry}
								{canEdit}
								onsave={(from, until) =>
									change(() =>
										actions.setTimes({
											protocolId,
											personId: entry.personId,
											from,
											until,
										}),
									)}
								onremove={() => setPresent(entry.personId, false)}
							/>
						</li>
					{/each}
				</ul>
			{/if}

			{#if canEdit}
				{#if Picker}
					<Field label={m.panel_add_person()}>
						<Picker bind:selected={chosen} />
					</Field>
					{#if chosenPerson !== undefined}
						<Button color="secondary" onclick={() => addChosen(chosenPerson)}>
							{m.panel_add_person_button()}
						</Button>
					{/if}
				{/if}

				<Heading level={3}>{m.panel_guests_heading()}</Heading>
				<form class="flex flex-col gap-3" onsubmit={addGuest}>
					<Field label={m.panel_guest_name()}>
						<Input bind:value={guestName} required maxlength={100} />
					</Field>
					<Field label={m.panel_guest_note()}>
						<Input bind:value={guestNote} maxlength={500} />
					</Field>
					<Button type="submit">{m.panel_add_guest()}</Button>
				</form>
			{/if}
			<Slot
				name="builtin:attendance/attendance.panel"
				props={{ protocolId, canEdit }}
			/>
		{/if}
	</div>
{/if}
