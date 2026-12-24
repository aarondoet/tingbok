<!--
	The export of a person's data (ADR 0075): the button on the person card, which downloads the ZIP, and what the
	export left out, so the user knows before they hand it over.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Button } from "@tingbok/plugin-sdk/ui";
	import { errorText } from "./errors.ts";
	import { m } from "./i18n.gen.js";
	import { saveFile } from "./save-file.ts";

	const { personId }: { personId: string } = $props();

	const actions = usePluginActions("builtin:people");
	type Answer = Awaited<ReturnType<typeof actions.exportPerson>>;

	let busy = $state(false);
	let done = $state<Extract<Answer, { ok: true }>["value"] | undefined>();
	let failure = $state<string | undefined>();

	async function run() {
		busy = true;
		done = undefined;
		failure = undefined;
		try {
			const answer = await actions.exportPerson({ personId });
			if (!answer.ok) {
				failure = errorText(answer.error);
				return;
			}
			saveFile(
				Uint8Array.from(atob(answer.value.zip), (char) => char.charCodeAt(0)),
				{ name: answer.value.filename, type: "application/zip" },
			);
			done = answer.value;
		} catch {
			failure = m.export_failed();
		} finally {
			busy = false;
		}
	}
</script>

<div class="flex flex-col items-start gap-2">
	<Button color="secondary" onclick={run} disabled={busy}>
		{m.export_person()}
	</Button>
	<p class="max-w-prose text-xs text-muted">{m.export_hint()}</p>
	<div role="status" class="flex max-w-prose flex-col gap-1">
		{#if busy}
			<p>{m.csv_wait()}</p>
		{:else if done}
			<p>{m.export_done({ name: done.filename })}</p>
			{#if done.others > 0}<p>{m.export_others({ count: done.others })}</p>{/if}
			{#if done.internal > 0}
				<p>{m.export_internal_you({ count: done.internal })}</p>
			{/if}
			{#if done.notIncluded.length > 0}
				<p>
					{m.export_not_included_list({ names: done.notIncluded.join(", ") })}
				</p>
			{/if}
		{/if}
	</div>
	{#if failure}<Alert kind="danger" role="alert">{failure}</Alert>{/if}
</div>
