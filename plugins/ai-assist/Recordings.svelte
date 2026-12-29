<!--
	The recordings of a protocol: how far each is, and the form for another one. The browser cuts a recording into parts
	and sends them one by one, so the page has to stay open meanwhile.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Checkbox,
		ConfirmDialog,
		type ConfirmationSnippet,
		Li,
		P,
		requestConfirmation,
		Ul,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import { errorText, useText } from "./labels.ts";
	import Notice from "./Notice.svelte";
	import type { Splitter } from "./split.ts";
	import { UploadEnded, uploadParts } from "./upload.ts";

	type Props = {
		protocolId: string;
		recordings: {
			id: string;
			name: string;
			missing: number[];
			parts: number;
			heard: number;
			failed?: string;
			assigning?: "waiting" | "failed";
		}[];
		/** Whether another recording may be uploaded. */
		canUpload: boolean;
		notice: { text: string; hash: string };
		onchange: () => Promise<void>;
		/** Loads what reads recordings, which is large. */
		load?: () => Promise<{
			openRecording: (file: Blob) => Promise<Splitter | undefined>;
		}>;
		/** Waits before a piece is sent again. */
		wait?: (seconds: number) => Promise<void>;
	};
	const {
		protocolId,
		recordings,
		canUpload,
		notice,
		onchange,
		load = () => import("./split.ts"),
		wait = (seconds) =>
			new Promise((resolve) => setTimeout(resolve, seconds * 1000)),
	}: Props = $props();

	const actions = usePluginActions("tingbok:ai-assist");
	type Recording = Props["recordings"][number];

	let files = $state<FileList>();
	let isAgreed = $state(false);
	/** What the page does with the chosen file. */
	let progress = $state.raw<{ done: number; parts?: number }>();
	let message = $state("");
	let problem = $state("");

	const file = $derived(files?.[0]);

	async function upload(event: SubmitEvent, chosen: File) {
		event.preventDefault();
		message = "";
		problem = "";
		progress = { done: 0 };
		let splitter: Splitter | undefined;
		try {
			splitter = await (await load()).openRecording(chosen);
			if (splitter === undefined) {
				problem = m.upload_unreadable();
				return;
			}
			const answer = await actions.startRecording({
				protocolId,
				name: chosen.name.slice(-255),
				size: chosen.size,
				seconds: splitter.seconds,
				notice: notice.hash,
				everybodyAgreed: true,
			});
			if (answer.problem !== undefined) {
				problem = useText(answer.problem);
				// A new notice has to be read and agreed to again.
				isAgreed = false;
				await onchange();
				return;
			}
			const missing = answer.missing!;
			await uploadParts(
				{ protocolId, recordingId: answer.id!, missing, splitter },
				{
					finishPart: actions.finishPart,
					fetch: (...request) => fetch(...request),
					wait,
				},
				(done) => (progress = { done, parts: missing.length }),
			);
			message = m.upload_done();
			files = undefined;
			isAgreed = false;
			await onchange();
		} catch (error) {
			problem =
				error instanceof UploadEnded
					? m.upload_ended()
					: m.upload_interrupted();
		} finally {
			splitter?.close();
			progress = undefined;
		}
	}

	async function run(work: () => Promise<unknown>) {
		problem = "";
		message = "";
		try {
			await work();
			await onchange();
		} catch {
			problem = m.action_failed();
		}
	}
	async function remove(recording: Recording) {
		if (!(await requestConfirmation(confirmRemove, recording))) return;
		await run(() =>
			actions.removeRecording({ protocolId, recordingId: recording.id }),
		);
	}
	const retry = ({ id }: Recording) =>
		run(() => actions.retry({ protocolId, id }));

	function stateOf(recording: Recording): string[] {
		const { parts, heard, missing, failed, assigning } = recording;
		return [
			heard === parts
				? m.recording_heard()
				: m.recording_progress({ heard, parts }),
			// While this page sends it, the progress of the upload says more.
			...(missing.length > 0 && progress === undefined
				? [m.recording_incomplete()]
				: []),
			...(failed === undefined
				? []
				: [m.recording_failed({ reason: errorText(failed) })]),
			...(assigning === "waiting" ? [m.recording_assigning()] : []),
			...(assigning === "failed" ? [m.recording_not_assigned()] : []),
		];
	}
</script>

<svelte:window
	onbeforeunload={(event) => {
		if (progress !== undefined) event.preventDefault();
	}}
/>

{#snippet confirmRemove({
	data,
	confirm,
	abort,
}: Parameters<ConfirmationSnippet<Recording>>[0])}
	<ConfirmDialog
		title={m.recording_remove_title({ name: data.name })}
		confirmLabel={m.recording_remove_confirm()}
		danger
		onconfirm={confirm}
		onabort={abort}
	>
		<P>{m.recording_remove_text()}</P>
	</ConfirmDialog>
{/snippet}

<div class="space-y-2">
	{#if recordings.length > 0}
		<Ul>
			{#each recordings as recording (recording.id)}
				<Li>
					<span class="font-medium break-all">{recording.name}</span>
					{#each stateOf(recording) as state, index (index)}
						<span class="block text-sm">{state}</span>
					{/each}
					<span class="flex flex-wrap gap-1">
						{#if recording.failed !== undefined || recording.assigning === "failed"}
							<Button
								type="button"
								color="secondary"
								aria-label={m.recording_retry({ name: recording.name })}
								onclick={() => retry(recording)}
							>
								{m.retry()}
							</Button>
						{/if}
						<Button
							type="button"
							color="secondary"
							aria-label={m.recording_remove({ name: recording.name })}
							onclick={() => remove(recording)}
						>
							{m.delete()}
						</Button>
					</span>
				</Li>
			{/each}
		</Ul>
	{/if}
	{#if canUpload}
		<form
			class="space-y-2"
			aria-label={m.upload_title()}
			onsubmit={(event) => upload(event, file!)}
		>
			<label class="grid gap-1 text-sm">
				<span class="font-medium">{m.upload_file()}</span>
				<input
					type="file"
					accept="audio/*,video/*"
					bind:files
					disabled={progress !== undefined}
					class="min-h-control max-w-full pointer-coarse:min-h-touch"
				/>
			</label>
			{#if file !== undefined}
				<Notice text={notice.text} />
				<Checkbox bind:checked={isAgreed} disabled={progress !== undefined}>
					{m.upload_agreed()}
				</Checkbox>
				<P class="text-sm text-muted">{m.upload_hint()}</P>
				<Button type="submit" disabled={!isAgreed || progress !== undefined}>
					{m.upload_start()}
				</Button>
			{/if}
		</form>
	{/if}
	<div aria-live="polite">
		{#if progress !== undefined}
			<P>
				{progress.parts === undefined
					? m.upload_reading()
					: m.upload_progress({ done: progress.done, parts: progress.parts })}
			</P>
		{:else if message !== ""}
			<P>{message}</P>
		{/if}
	</div>
	{#if problem !== ""}
		<Alert kind="danger"><p role="alert">{problem}</p></Alert>
	{/if}
</div>
