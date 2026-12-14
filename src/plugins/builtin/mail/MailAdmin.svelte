<!--
	The mail administration in the admin settings: the newest entries of the delivery log, a retry for a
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
	};

	function reasonOf(error: string): string {
		return reasonText[error]?.() ?? error;
	}

	async function load(): Promise<void> {
		deliveries = await actions.deliveries({ limit: 100 });
	}

	onMount(() => {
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
					<TableCell>{delivery.to}</TableCell>
					<TableCell>{delivery.subject}</TableCell>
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
