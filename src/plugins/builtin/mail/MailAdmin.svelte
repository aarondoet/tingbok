<!--
	The mail administration in the admin settings: what sends the mails, once a plugin offers a way, the newest entries of the delivery log, a retry for a
	failed mail, and a test mail to an address. A failed mail can be sent again once its body is still kept.
	Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Field,
		Heading,
		Input,
		NoScriptNotice,
		P,
		Select,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";

	const actions = usePluginActions("builtin:mail");
	type Delivery = Awaited<ReturnType<typeof actions.deliveries>>[number];

	let deliveries = $state<Delivery[]>([]);
	let loaded = $state(false);
	let failed = $state(false);
	let notice = $state("");
	let testTo = $state("");
	let sendingTest = $state(false);
	let testFailed = $state(false);

	/** The text of each delivery state, from the messages. */
	const stateText: Record<Delivery["state"], () => string> = {
		queued: m.state_queued,
		sending: m.state_sending,
		sent: m.state_sent,
		failed: m.state_failed,
		omitted: m.state_omitted,
		"dry-run": m.state_dry_run,
	};

	/** The explanation of each reason code the log records; any other text is shown as it is. */
	const reasonText: Record<string, () => string> = {
		"invalid-target": m.reason_invalid_target,
		"unknown-handle": m.reason_unknown_handle,
		"people-unavailable": m.reason_people_unavailable,
		archived: m.reason_archived,
		"no-address": m.reason_no_address,
		"no-template": m.reason_no_template,
		"no-pdf": m.reason_no_pdf,
		"unknown-type": m.reason_unknown_type,
	};

	function reasonOf(error: string): string {
		return reasonText[error]?.() ?? error;
	}

	async function load(): Promise<void> {
		deliveries = await actions.deliveries({ limit: 100 });
	}

	type Sending = Awaited<ReturnType<typeof actions.transports>>;
	let sending = $state.raw<Sending | undefined>();
	let sendingOutcome = $state<"saved" | "failed" | undefined>();
	/** The chosen transport while its plugin does not run: it stays chosen until somebody picks another one. */
	const missing = $derived(
		sending !== undefined &&
			sending.chosen !== "" &&
			!sending.transports.some(({ key }) => key === sending!.chosen)
			? sending.chosen
			: undefined,
	);

	async function choose(key: string): Promise<void> {
		sendingOutcome = undefined;
		try {
			const { outcome } = await actions.chooseTransport({ key });
			sending = await actions.transports({});
			sendingOutcome = outcome === "saved" ? "saved" : "failed";
		} catch {
			sendingOutcome = "failed";
		}
	}

	onMount(() => {
		actions
			.transports({})
			.then((found) => {
				sending = found;
			})
			.catch(() => {
				failed = true;
			});
		load()
			.catch(() => {
				failed = true;
			})
			.finally(() => {
				loaded = true;
			});
	});

	async function retry(deliveryId: string): Promise<void> {
		notice = "";
		try {
			const { outcome } = await actions.retry({ deliveryId });
			if (outcome === "queued") notice = m.log_retry_done();
			await load();
		} catch {
			failed = true;
		}
	}

	async function sendTest(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		sendingTest = true;
		notice = "";
		testFailed = false;
		try {
			await actions.testMail({ to: testTo });
			notice = m.test_sent();
			await load();
		} catch {
			testFailed = true;
		} finally {
			sendingTest = false;
		}
	}
</script>

<NoScriptNotice />

{#if sending !== undefined && (sending.transports.length > 0 || missing !== undefined)}
	<Heading level={2}>{m.transport_title()}</Heading>
	<Field label={m.transport_choice()} hint={m.transport_hint()}>
		<Select
			value={sending.chosen}
			onchange={(event) => choose(event.currentTarget.value)}
		>
			<option value="">{m.transport_smtp()}</option>
			{#each sending.transports as { key, label } (key)}
				<!-- The value is spread: a plain `value={…}` makes Svelte add a fallback for a missing value, which can never be taken. -->
				<option {...{ value: key }}>{label}</option>
			{/each}
			{#if missing !== undefined}
				<option {...{ value: missing }}>
					{m.transport_missing({ transport: missing })}
				</option>
			{/if}
		</Select>
	</Field>
	{#if !sending.ready}
		<Alert kind="warning">{m.transport_not_ready()}</Alert>
	{/if}
	{#if sendingOutcome === "saved"}
		<P role="status">{m.transport_saved()}</P>
	{:else if sendingOutcome === "failed"}
		<Alert kind="danger">
			<p role="alert">{m.transport_failed()}</p>
		</Alert>
	{/if}
{/if}

<Heading level={2}>{m.log_title()}</Heading>

{#if failed}
	<Alert kind="danger">
		<p role="alert">{m.log_failed()}</p>
	</Alert>
{/if}
{#if notice}
	<Alert kind="success">
		<p role="status">{notice}</p>
	</Alert>
{/if}

{#if loaded && deliveries.length === 0}
	<P>{m.log_empty()}</P>
{:else if deliveries.length > 0}
	<Table>
		<TableCaption>{m.log_title()}</TableCaption>
		<TableHead>
			<TableRow>
				<TableHeaderCell scope="col">{m.log_column_to()}</TableHeaderCell>
				<TableHeaderCell scope="col">{m.log_column_subject()}</TableHeaderCell>
				<TableHeaderCell scope="col">{m.log_column_sender()}</TableHeaderCell>
				<TableHeaderCell scope="col">{m.log_column_state()}</TableHeaderCell>
				<TableHeaderCell scope="col">{m.log_column_attempts()}</TableHeaderCell>
				<TableHeaderCell scope="col">{m.log_column_created()}</TableHeaderCell>
				<TableHeaderCell scope="col">
					<span class="sr-only">{m.log_retry()}</span>
				</TableHeaderCell>
			</TableRow>
		</TableHead>
		<TableBody>
			{#each deliveries as delivery (delivery.id)}
				<TableRow>
					<TableCell>
						<span>{delivery.to}</span>
						{#if delivery.cc.length > 0}
							<span class="block text-xs text-fg/70">
								{m.log_cc({ addresses: delivery.cc.join(", ") })}
							</span>
						{/if}
					</TableCell>
					<TableCell>{delivery.subject}</TableCell>
					<TableCell>{delivery.sender ?? ""}</TableCell>
					<TableCell>
						<span>{stateText[delivery.state]()}</span>
						{#if delivery.lastError}
							<span class="block text-xs text-fg/70">
								{reasonOf(delivery.lastError)}
							</span>
						{/if}
					</TableCell>
					<TableCell>{delivery.attempts}</TableCell>
					<TableCell>{delivery.createdAt}</TableCell>
					<TableCell>
						{#if delivery.retryable}
							<Button color="secondary" onclick={() => retry(delivery.id)}>
								{m.log_retry()}
							</Button>
						{/if}
					</TableCell>
				</TableRow>
			{/each}
		</TableBody>
	</Table>
{/if}

<Heading level={3}>{m.test_title()}</Heading>
{#if testFailed}
	<Alert kind="danger">
		<p role="alert">{m.test_failed()}</p>
	</Alert>
{/if}
<form onsubmit={sendTest}>
	<Field label={m.test_to()}>
		<Input type="email" bind:value={testTo} autocomplete="off" required />
	</Field>
	<Button type="submit" color="secondary" disabled={sendingTest}>
		{m.test_send()}
	</Button>
</form>
