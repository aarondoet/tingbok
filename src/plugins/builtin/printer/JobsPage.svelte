<!--
	The print jobs of the signed-in user, newest first, with their status. A protocol's job can be printed
	again; that is confirmed first, because the earlier job may already have printed. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		ConfirmDialog,
		Heading,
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
	import { errorText } from "./errors.ts";
	import { m } from "./i18n.gen.js";

	const actions = usePluginActions("builtin:printer");
	type Job = Awaited<ReturnType<typeof actions.jobs>>[number];

	let jobs = $state<Job[]>([]);
	let loaded = $state(false);
	/** Why the jobs cannot be shown, or the last one not printed again. */
	let failure = $state("");
	let notice = $state("");
	let confirming = $state<string | undefined>(undefined);

	/** The text of each job state, from the messages. */
	const stateText: Record<Job["state"], () => string> = {
		queued: m.state_queued,
		submitting: m.state_submitting,
		submitted: m.state_submitted,
		completed: m.state_completed,
		aborted: m.state_aborted,
		canceled: m.state_canceled,
		failed: m.state_failed,
		unknown: m.state_unknown,
	};

	async function load(): Promise<void> {
		jobs = await actions.jobs({});
	}

	onMount(() => {
		load()
			.catch(() => {
				failure = m.jobs_failed();
			})
			.finally(() => {
				loaded = true;
			});
	});

	async function reprint(jobId: string): Promise<void> {
		confirming = undefined;
		notice = "";
		failure = "";
		try {
			await actions.printAgain({ jobId });
			notice = m.print_queued();
			await load();
		} catch (caught) {
			failure = errorText(
				caught,
				notice === "" ? m.print_error() : m.jobs_failed(),
			);
		}
	}
</script>

<NoScriptNotice />

<Heading level={1}>{m.jobs_title()}</Heading>

{#if failure}
	<Alert kind="danger">
		<p role="alert">{failure}</p>
	</Alert>
{/if}
{#if notice}
	<Alert kind="success">
		<p role="status">{notice}</p>
	</Alert>
{/if}

{#if loaded && jobs.length === 0}
	<P>{m.jobs_empty()}</P>
{:else if jobs.length > 0}
	<Table>
		<TableCaption>{m.jobs_title()}</TableCaption>
		<TableHead>
			<TableRow>
				<TableHeaderCell scope="col">{m.jobs_column_job()}</TableHeaderCell>
				<TableHeaderCell scope="col">{m.jobs_column_printer()}</TableHeaderCell>
				<TableHeaderCell scope="col">{m.jobs_column_status()}</TableHeaderCell>
				<TableHeaderCell scope="col">
					<span class="sr-only">{m.print_again()}</span>
				</TableHeaderCell>
			</TableRow>
		</TableHead>
		<TableBody>
			{#each jobs as job (job.id)}
				{const label = $derived(stateText[job.state]())}
				<TableRow>
					<TableCell>{job.jobName}</TableCell>
					<TableCell>{job.printerName}</TableCell>
					<TableCell>
						<span>{label}</span>
						{#if job.lastError}
							<span class="block text-xs text-fg/70">{job.lastError}</span>
						{/if}
					</TableCell>
					<TableCell>
						{#if job.reprintable}
							<Button color="secondary" onclick={() => (confirming = job.id)}>
								{m.print_again()}
							</Button>
						{/if}
					</TableCell>
				</TableRow>
			{/each}
		</TableBody>
	</Table>
{/if}

{#if confirming !== undefined}
	{const target = $derived(confirming)}
	<ConfirmDialog
		title={m.print_again_title()}
		confirmLabel={m.print_again_confirm()}
		danger
		onconfirm={() => reprint(target)}
		onabort={() => (confirming = undefined)}
	>
		<P>{m.print_again_message()}</P>
	</ConfirmDialog>
{/if}
