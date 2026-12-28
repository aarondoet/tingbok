<!-- The form for a new resolution of a meeting type, or for the draft of one. Needs JavaScript. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		A,
		Alert,
		Button,
		DatePicker,
		Field,
		Heading,
		Input,
		NoScriptNotice,
		P,
		Select,
		Textarea,
		TimePicker,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount, tick } from "svelte";
	import { m } from "./i18n.gen.js";
	import { draftProblem } from "./labels.ts";
	import { LIST_PAGE, resolutionPage } from "./paths.ts";
	import { wallText } from "./times.ts";
	import { TEXT_MAX, TITLE_MAX } from "./types.ts";

	const { data }: { data: { params: Record<string, string> } } = $props();

	const actions = usePluginActions("tingbok:circulation");
	type Form = Awaited<ReturnType<typeof actions.draft>>;

	const typeId = $derived(data.params["type"] ?? "");
	const id = $derived(data.params["id"]);

	let phase = $state<"loading" | "failed" | "gone" | "ready">("loading");
	let form = $state.raw<Form>();
	let kindId = $state("");
	let title = $state("");
	let body = $state("");
	let day = $state.raw<Temporal.PlainDate>();
	let time = $state.raw<Temporal.PlainTime>();
	let approves = $state("");
	let problem = $state("");
	let busy = $state(false);
	/** The draft as it was saved; its link opens at once. */
	let saved = $state<string>();
	let link = $state<HTMLElement>();
	/** Somebody chose the deadline, so another kind no longer suggests one. */
	let isChosen = false;

	function suggest(deadline: string) {
		const at = Temporal.PlainDateTime.from(deadline);
		day = at.toPlainDate();
		time = at.toPlainTime();
	}

	onMount(async () => {
		try {
			form = await actions.draft({
				typeId,
				...(id === undefined ? {} : { id }),
			});
		} catch {
			phase = "failed";
			return;
		}
		const { stored, kinds } = form;
		if (id !== undefined && stored === undefined) {
			phase = "gone";
			return;
		}
		kindId = stored?.kindId ?? kinds[0]?.id ?? "";
		title = stored?.title ?? "";
		body = stored?.body ?? "";
		approves = stored?.approves ?? "";
		isChosen = stored !== undefined;
		const deadline = stored?.deadline ?? kinds[0]?.deadline;
		if (deadline !== undefined) suggest(deadline);
		phase = "ready";
	});

	function chooseKind() {
		if (!isChosen)
			suggest(form!.kinds.find((kind) => kind.id === kindId)!.deadline);
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		problem = "";
		if (day === undefined || time === undefined) {
			problem = draftProblem("deadline");
			return;
		}
		busy = true;
		try {
			const answer = await actions.saveDraft({
				typeId,
				...(id === undefined ? {} : { id }),
				kindId,
				title,
				body,
				deadline: wallText(day.toPlainDateTime(time)),
				...(approves === "" ? {} : { approves }),
			});
			if (answer.problem !== undefined) problem = draftProblem(answer.problem);
			saved = answer.id;
		} catch {
			problem = m.action_failed();
		} finally {
			busy = false;
		}
		if (saved === undefined) return;
		await tick();
		link!.querySelector("a")!.click();
	}
</script>

<div class="max-w-prose space-y-4">
	<Heading level={1}>{m.draft_heading()}</Heading>
	<NoScriptNotice />
	{#if phase === "failed"}
		<Alert kind="danger">{m.draft_failed()}</Alert>
	{:else if phase === "gone"}
		<Alert kind="warning">{draftProblem("gone")}</Alert>
	{:else if phase === "loading" || form === undefined}
		<P role="status">{m.loading()}</P>
	{:else if form.kinds.length === 0}
		<Alert kind="info">{m.draft_no_kinds({ type: form.typeName })}</Alert>
	{:else}
		<P>{m.draft_type({ type: form.typeName })}</P>
		<!-- The server checks the fields: the browser's own check knows the time only in steps of half an hour. -->
		<form class="space-y-3" onsubmit={save} novalidate>
			<Field label={m.draft_kind()} required>
				<Select bind:value={kindId} onchange={chooseKind}>
					{#each form.kinds as kind (kind.id)}
						<option {...{ value: kind.id }}>{kind.name}</option>
					{/each}
				</Select>
			</Field>
			<Field label={m.draft_title()} required>
				<Input bind:value={title} maxlength={TITLE_MAX} />
			</Field>
			<Field label={m.draft_body()} hint={m.draft_body_hint()}>
				<Textarea bind:value={body} rows={8} maxlength={TEXT_MAX} />
			</Field>
			<Field
				group
				label={m.draft_deadline()}
				hint={m.draft_deadline_hint({ zone: form.timeZone })}
			>
				<div class="flex flex-wrap gap-2">
					<Field label={m.draft_day()} required>
						<DatePicker
							bind:value={
								() => day,
								(value) => {
									day = value;
									isChosen = true;
								}
							}
						/>
					</Field>
					<Field label={m.draft_time()} required>
						<TimePicker
							bind:value={
								() => time,
								(value) => {
									time = value;
									isChosen = true;
								}
							}
						/>
					</Field>
				</div>
			</Field>
			{#if form.approvable.length > 0}
				<Field label={m.draft_approves()} hint={m.draft_approves_hint()}>
					<Select bind:value={approves}>
						<option value="">{m.draft_approves_none()}</option>
						{#each form.approvable as { id: protocolId, name } (protocolId)}
							<option {...{ value: protocolId }}>{name}</option>
						{/each}
					</Select>
				</Field>
			{/if}
			<Button type="submit" color="primary" disabled={busy}>
				{m.draft_save()}
			</Button>
			{#if problem !== ""}
				<Alert kind="danger"><p role="alert">{problem}</p></Alert>
			{/if}
			{#if saved !== undefined}
				<div role="status" bind:this={link}>
					<A standalone href={resolutionPage(saved)}>
						{m.draft_saved({ id: saved })}
					</A>
				</div>
			{/if}
		</form>
	{/if}
	<P><A standalone href={LIST_PAGE}>{m.back()}</A></P>
</div>
