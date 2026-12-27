<!--
	The approval of a published protocol's minutes, below its read-only view (the `protocol.view.footer` slot), for
	editors of the protocol. It shows the current approval and sets it: at a meeting (a date, optionally the
	approving protocol), by circulation (an optional reference), through an approval motion that the approval then
	follows, or not approved. Needs JavaScript; without it a notice says so, and the badge under the title still
	shows the state. The server checks every change again.
-->
<script lang="ts">
	import { Slot, usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		Alert,
		Button,
		ConfirmDialog,
		DatePicker,
		Field,
		Input,
		P,
		Radio,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { APPROVAL_REFERENCE_MAX } from "./approval-limits.ts";
	import { m } from "./i18n.gen.js";

	type Props = {
		protocolId: string;
		status: string;
		canEdit: boolean;
	};
	const { protocolId, status, canEdit }: Props = $props();

	const actions = usePluginActions("builtin:meetings");
	type Form = Awaited<ReturnType<typeof actions.approvalForm>>;
	type Approval = Form["approval"];
	type Kind = "meeting" | "circulation" | "motion" | "none";

	let form = $state.raw<Form | undefined>();
	let failed = $state(false);
	let kind = $state<Kind>("none");
	let date = $state<Temporal.PlainDate | undefined>();
	let approvingProtocolId = $state("");
	let reference = $state("");
	let motionId = $state("");
	let saving = $state(false);
	let error = $state<string | undefined>();
	let saved = $state(false);
	/** A change that clears an approval or a motion link, waiting for its confirmation. */
	let clearing = $state.raw<{ protocolId: string; kind: "none" }>();

	/** The form's fields from an approval: what it is now, so saving unchanged changes nothing. */
	function fill(current: Approval) {
		kind =
			current.motionId !== undefined
				? "motion"
				: current.state === "approved"
					? "meeting"
					: current.state === "circulation"
						? "circulation"
						: "none";
		date =
			current.date === undefined
				? undefined
				: Temporal.PlainDate.from(current.date);
		approvingProtocolId = current.approvingProtocolId ?? "";
		reference = current.reference ?? "";
		motionId = current.motionId ?? "";
	}

	onMount(async () => {
		if (!canEdit || status !== "published") return;
		try {
			form = await actions.approvalForm({ protocolId });
			fill(form.approval);
		} catch {
			failed = true;
		}
	});

	/** The text of a refused change (the server's reason, in the reader's language), else a generic one. */
	function errorText(thrown: unknown): string {
		const body = (thrown as { body?: { code?: unknown; message?: unknown } })
			.body;
		return body?.code === "action-refused" && typeof body.message === "string"
			? body.message
			: m.approval_failed();
	}

	/** The change the fields describe; `undefined` while a required field is empty. */
	function change() {
		switch (kind) {
			case "meeting":
				return date === undefined
					? undefined
					: {
							protocolId,
							kind,
							date: date.toString(),
							...(approvingProtocolId === "" ? {} : { approvingProtocolId }),
						};
			case "circulation":
				return {
					protocolId,
					kind,
					...(reference.trim() === "" ? {} : { reference }),
				};
			case "motion":
				return motionId === "" ? undefined : { protocolId, kind, motionId };
			case "none":
				return { protocolId, kind };
		}
	}

	/** Whether an approval is anything but "not approved, no motion linked": clearing it needs a confirmation. */
	const isSet = (approval: Approval) =>
		approval.state !== "unapproved" || approval.motionId !== undefined;

	function save(event: SubmitEvent) {
		event.preventDefault();
		error = undefined;
		saved = false;
		const input = change();
		if (input === undefined) {
			error = m.approval_incomplete();
			return;
		}
		if (input.kind === "none" && isSet(form!.approval)) {
			clearing = { protocolId, kind: "none" };
			return;
		}
		void write(input);
	}

	async function write(input: NonNullable<ReturnType<typeof change>>) {
		clearing = undefined;
		saving = true;
		try {
			const approval = await actions.setApproval(input);
			form = { ...form!, approval, refusal: undefined };
			fill(approval);
			saved = true;
		} catch (thrown) {
			error = errorText(thrown);
		} finally {
			saving = false;
		}
	}

	/** A protocol of the select: its date, and its title when it has one. */
	function protocolLabel(entry: Form["protocols"][number]): string {
		const date = Temporal.PlainDate.from(entry.date);
		return entry.title === undefined
			? m.approval_protocol_option_untitled({ date })
			: m.approval_protocol_option({ title: entry.title, date });
	}

	/** What an approval is, in words. */
	function currentText(approval: Approval): string {
		if (approval.state === "approved") {
			const date = Temporal.PlainDate.from(approval.date!);
			return approval.motionId === undefined
				? m.approval_current_approved({ date })
				: m.approval_current_approved_motion({
						date,
						motion: approval.motionId,
					});
		}
		if (approval.state === "circulation") {
			return approval.reference === undefined
				? m.approval_current_circulation()
				: m.approval_current_circulation_reference({
						reference: approval.reference,
					});
		}
		return approval.motionId === undefined
			? m.approval_current_none()
			: m.approval_current_waiting({ motion: approval.motionId });
	}
</script>

{#if canEdit && status === "published"}
	<section
		class="mt-4 flex flex-col gap-2 rounded border border-border p-3"
		aria-labelledby="approval-title"
	>
		<h2 id="approval-title" class="text-base font-semibold">
			{m.approval_title()}
		</h2>
		<noscript><P>{m.approval_noscript()}</P></noscript>
		{#if failed}
			<Alert kind="danger">{m.approval_load_failed()}</Alert>
		{:else if form === undefined}
			<P role="status">{m.approval_loading()}</P>
		{:else}
			<P>{currentText(form.approval)}</P>
			{#if form.refusal !== undefined}
				<Alert kind="warning">
					{m.approval_refused({ reason: form.refusal })}
				</Alert>
			{/if}
			{#if form.approval.stale}
				<Alert kind="warning">{m.approval_stale_hint()}</Alert>
			{/if}
			<!-- The panel reports a missing required field itself, in the live region below. -->
			<form class="flex flex-col gap-3" novalidate onsubmit={save}>
				<Field label={m.approval_kind_label()} group>
					<div class="flex flex-col">
						<Radio name="approval-kind" value="meeting" bind:group={kind}>
							{m.approval_kind_meeting()}
						</Radio>
						<Radio name="approval-kind" value="circulation" bind:group={kind}>
							{m.approval_kind_circulation()}
						</Radio>
						{#if form.motions !== undefined}
							<Radio name="approval-kind" value="motion" bind:group={kind}>
								{m.approval_kind_motion()}
							</Radio>
						{/if}
						<Radio name="approval-kind" value="none" bind:group={kind}>
							{m.approval_kind_none()}
						</Radio>
					</div>
				</Field>
				{#if kind === "meeting"}
					<Field label={m.approval_date()} required>
						<DatePicker
							bind:value={date}
							min={Temporal.PlainDate.from(form.minDate)}
							required
						/>
					</Field>
					<Field
						label={m.approval_protocol()}
						hint={m.approval_protocol_hint()}
					>
						<Select bind:value={approvingProtocolId}>
							<option value="">{m.approval_protocol_none()}</option>
							<!-- v8 ignore start -- the update check the Svelte compiler adds to each option value: the list is loaded once -->
							{#each form.protocols as entry (entry.protocolId)}
								<option value={entry.protocolId}>{protocolLabel(entry)}</option>
							{/each}
							<!-- v8 ignore stop -->
						</Select>
					</Field>
				{:else if kind === "circulation"}
					<Field
						label={m.approval_reference()}
						hint={m.approval_reference_hint()}
					>
						<Input bind:value={reference} maxlength={APPROVAL_REFERENCE_MAX} />
					</Field>
				{:else if kind === "motion"}
					<Field
						label={m.approval_motion()}
						hint={m.approval_motion_hint()}
						required
					>
						<Select bind:value={motionId} required>
							<option value="">{m.approval_motion_choose()}</option>
							<!-- v8 ignore start -- the update check the Svelte compiler adds to each option value: the list is loaded once -->
							{#each form.motions ?? [] as entry (entry.motionId)}
								<option value={entry.motionId}>
									{m.approval_motion_option({
										motion: entry.motionId,
										date: Temporal.PlainDate.from(entry.createdOn),
									})}
								</option>
							{/each}
							<!-- v8 ignore stop -->
						</Select>
					</Field>
				{/if}
				<div aria-live="polite">
					{#if error}
						<Alert kind="danger">{error}</Alert>
					{:else if saved}
						<P>{m.approval_saved()}</P>
					{/if}
				</div>
				<div>
					<Button type="submit" disabled={saving}>{m.approval_save()}</Button>
				</div>
			</form>
			<Slot
				name="builtin:meetings/approval.panel"
				props={{ protocolId, state: form.approval.state }}
			/>
		{/if}
	</section>
	{#if clearing !== undefined}
		{const input = $derived(clearing)}
		<ConfirmDialog
			title={m.approval_clear_title()}
			confirmLabel={m.approval_clear_confirm()}
			danger
			onconfirm={() => void write(input)}
			onabort={() => (clearing = undefined)}
		>
			<P>{m.approval_clear_body()}</P>
		</ConfirmDialog>
	{/if}
{/if}
