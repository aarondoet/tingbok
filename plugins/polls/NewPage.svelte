<!-- The form for a new poll. It starts at once, so it asks before it sends the mails. Needs JavaScript. -->
<script lang="ts">
	import { usePlugin, usePluginActions } from "@tingbok/plugin-sdk/client";
	import type { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		A,
		Alert,
		Button,
		Checkbox,
		type ComboboxOption,
		DatePicker,
		Field,
		Heading,
		Input,
		NoScriptNotice,
		P,
		Radio,
		Textarea,
		TimePicker,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount, tick } from "svelte";
	import { readAddresses } from "./addresses.ts";
	import { m } from "./i18n.gen.js";
	import { createProblem, failureText } from "./labels.ts";
	import { LIST_PAGE, pollPage } from "./paths.ts";
	import { wallText } from "./times.ts";
	import { type Kind, OPTIONS_MAX, TEXT_MAX, TITLE_MAX } from "./types.ts";

	const actions = usePluginActions("tingbok:polls");
	const PersonPicker = usePlugin("builtin:people")?.PersonPicker;
	const uid = $props.id();
	type Form = Awaited<ReturnType<typeof actions.form>>;

	interface Slot {
		key: number;
		day?: Temporal.PlainDate | undefined;
		from?: Temporal.PlainTime | undefined;
		to?: Temporal.PlainTime | undefined;
	}

	let phase = $state<"loading" | "failed" | "ready">("loading");
	let form = $state.raw<Form>();
	let kind = $state<Kind>("dates");
	let title = $state("");
	let body = $state("");
	let slots = $state.raw<Slot[]>([{ key: 0 }, { key: 1 }]);
	let nextKey = 2;
	let labels = $state("");
	let anonymous = $state(false);
	let multiple = $state(false);
	let open = $state(true);
	let asked = $state<ComboboxOption[]>([]);
	let addresses = $state("");
	let link = $state(false);
	let day = $state.raw<Temporal.PlainDate>();
	let time = $state.raw<Temporal.PlainTime>();
	let problem = $state("");
	let busy = $state(false);
	/** The poll as it was started; its link opens at once. */
	let started = $state<string>();
	let opener = $state<HTMLElement>();

	const isAnonymous = $derived(kind === "question" && anonymous);

	onMount(async () => {
		try {
			form = await actions.form({});
			// Most organisers want to answer as well; they can take themselves off.
			if (form.self !== undefined) asked = [form.self];
			phase = "ready";
		} catch {
			phase = "failed";
		}
	});

	const change = (key: number, values: Partial<Slot>) => {
		slots = slots.map((slot) =>
			slot.key === key ? { ...slot, ...values } : slot,
		);
	};
	/** A new date starts with the times of the last one. */
	const addSlot = () => {
		const last = slots.at(-1);
		slots = [...slots, { key: nextKey++, from: last?.from, to: last?.to }];
	};
	const removeSlot = (key: number) => {
		slots = slots.filter((slot) => slot.key !== key);
	};

	/** A date as the server takes it; one without a day or a time stays incomplete, and the server says so. */
	function slotOf({ day: on, from, to }: Slot) {
		if (on === undefined || from === undefined) return { start: "" };
		const start = on.toPlainDateTime(from);
		if (to === undefined) return { start: wallText(start) };
		const end = on.toPlainDateTime(to);
		const isNextDay = wallText(end) <= wallText(start);
		return {
			start: wallText(start),
			end: wallText(isNextDay ? end.add({ days: 1 }) : end),
		};
	}

	async function start(event: SubmitEvent) {
		event.preventDefault();
		problem = "";
		const typed = readAddresses(addresses);
		if ("wrong" in typed) {
			problem = m.new_addresses_wrong({ line: typed.wrong });
			return;
		}
		if ((day === undefined) !== (time === undefined)) {
			problem = createProblem("deadline");
			return;
		}
		busy = true;
		try {
			const answer = await actions.create({
				kind,
				title,
				body,
				options:
					kind === "dates"
						? slots.map(slotOf)
						: labels
								.split("\n")
								.filter((line) => line.trim() !== "")
								.map((label) => ({ label })),
				anonymous,
				multiple,
				open,
				...(day === undefined
					? {}
					: { deadline: wallText(day.toPlainDateTime(time!)) }),
				people: asked.map(({ value }) => value),
				addresses: typed.addresses,
				link,
			});
			if (answer.problem !== undefined) problem = createProblem(answer.problem);
			started = answer.id;
		} catch (error) {
			problem = failureText(error);
		} finally {
			busy = false;
		}
		if (started === undefined) return;
		await tick();
		opener!.querySelector("a")!.click();
	}
</script>

<div class="max-w-prose space-y-4">
	<Heading level={1}>{m.new_heading()}</Heading>
	<NoScriptNotice />
	{#if phase === "failed"}
		<Alert kind="danger">{m.action_failed()}</Alert>
	{:else if phase === "loading" || form === undefined}
		<P role="status">{m.loading()}</P>
	{:else}
		<!-- The server checks the fields: the browser's own check knows a time only in steps of half an hour. -->
		<form class="space-y-4" onsubmit={start} novalidate>
			<Field group label={m.new_kind()}>
				<div class="flex flex-wrap gap-x-4">
					<Radio name={uid} value="dates" bind:group={kind}>
						{m.kind_dates()}
					</Radio>
					<Radio name={uid} value="question" bind:group={kind}>
						{m.kind_question()}
					</Radio>
				</div>
			</Field>
			<Field label={m.new_title()} required>
				<Input bind:value={title} maxlength={TITLE_MAX} />
			</Field>
			<Field label={m.new_body()} hint={m.new_body_hint()}>
				<Textarea bind:value={body} rows={4} maxlength={TEXT_MAX} />
			</Field>

			{#if kind === "dates"}
				<Field
					group
					label={m.new_slots()}
					hint={m.new_slots_hint({ zone: form.timeZone })}
				>
					<ol class="space-y-3">
						{#each slots as slot, index (slot.key)}
							<li>
								<fieldset class="flex flex-wrap items-end gap-2">
									<legend class="text-sm font-medium">
										{m.new_slot({ number: index + 1 })}
									</legend>
									<Field label={m.new_slot_day()} required>
										<DatePicker
											bind:value={
												() => slot.day,
												(value) => change(slot.key, { day: value })
											}
										/>
									</Field>
									<Field label={m.new_slot_from()} required>
										<TimePicker
											date={slot.day}
											timeZone={form.timeZone}
											bind:value={
												() => slot.from,
												(value) => change(slot.key, { from: value })
											}
										/>
									</Field>
									<Field label={m.new_slot_to()}>
										<TimePicker
											bind:value={
												() => slot.to,
												(value) => change(slot.key, { to: value })
											}
										/>
									</Field>
									{#if slots.length > 2}
										<Button
											color="secondary"
											onclick={() => removeSlot(slot.key)}
										>
											{m.new_slot_remove({ number: index + 1 })}
										</Button>
									{/if}
								</fieldset>
							</li>
						{/each}
					</ol>
				</Field>
				<Button
					color="secondary"
					disabled={slots.length >= OPTIONS_MAX}
					onclick={addSlot}
				>
					{m.new_slot_add()}
				</Button>
			{:else}
				<Field label={m.new_options()} hint={m.new_options_hint()} required>
					<Textarea bind:value={labels} rows={5} />
				</Field>
				<Field label={m.new_anonymous()} hint={m.new_anonymous_hint()} group>
					<Checkbox bind:checked={anonymous}>{m.new_anonymous()}</Checkbox>
				</Field>
			{/if}
			{#if kind === "question" && !isAnonymous}
				<Checkbox bind:checked={multiple}>{m.new_multiple()}</Checkbox>
			{/if}
			{#if !isAnonymous}
				<div>
					<Checkbox bind:checked={open}>
						{kind === "dates" ? m.new_open_dates() : m.new_open_question()}
					</Checkbox>
				</div>
			{/if}

			<section class="space-y-3" aria-labelledby="polls-people">
				<Heading level={2} id="polls-people">{m.new_people()}</Heading>
				<P>{m.new_people_hint()}</P>
				{#if !form.mail}
					<Alert kind="warning">{m.new_no_mail()}</Alert>
				{/if}
				{#if PersonPicker !== undefined}
					<Field label={m.new_directory()}>
						<PersonPicker multiple includeGroups bind:selected={asked} />
					</Field>
				{/if}
				<Field label={m.new_addresses()} hint={m.new_addresses_hint()}>
					<Textarea bind:value={addresses} rows={3} />
				</Field>
				{#if !isAnonymous}
					<Checkbox bind:checked={link}>{m.new_link()}</Checkbox>
					{#if link}
						<P>{m.link_hint()}</P>
						{#if open}
							<P>{m.link_hint_open()}</P>
						{/if}
					{/if}
				{/if}
			</section>

			<Field
				group
				label={m.new_deadline()}
				hint={m.new_deadline_hint({ zone: form.timeZone })}
			>
				<div class="flex flex-wrap gap-2">
					<Field label={m.new_deadline_day()}>
						<DatePicker bind:value={day} />
					</Field>
					<Field label={m.new_deadline_time()}>
						<TimePicker bind:value={time} />
					</Field>
				</div>
			</Field>
			<Button type="submit" color="primary" disabled={busy}>
				{m.new_start()}
			</Button>
			{#if problem !== ""}
				<Alert kind="danger"><p role="alert">{problem}</p></Alert>
			{/if}
			{#if started !== undefined}
				<div role="status" bind:this={opener}>
					<A standalone href={pollPage(started)}>{m.new_started()}</A>
				</div>
			{/if}
		</form>
	{/if}
	<P><A standalone href={LIST_PAGE}>{m.back()}</A></P>
</div>
