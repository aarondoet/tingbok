<!-- Whether a published protocol is in the archive, below its text and for its editors only, with a way to send it. -->
<script lang="ts">
	import type { SlotProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import { Alert, Button, Li, P, Ul } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";
	import { errorText } from "./labels.ts";

	const { protocolId, status, canEdit }: SlotProps["protocol.view.footer"] =
		$props();

	const actions = usePluginActions("tingbok:archive");
	type Entry = Awaited<ReturnType<typeof actions.panel>>["targets"][number];

	let targets = $state.raw<Entry[]>([]);
	let outcome = $state<"sent" | "failed">();
	let loadFailed = $state(false);
	let isBusy = $state(false);

	const load = async () => {
		({ targets } = await actions.panel({ protocolId }));
	};
	onMount(async () => {
		if (status !== "published" || !canEdit) return;
		await load().catch(() => (loadFailed = true));
	});

	const WAITS_FOR = {
		published: m.panel_missing,
		approved: m.panel_waits_approved,
		signed: m.panel_waits_signed,
	};
	function stateOf(entry: Entry): string {
		const { name, moment, isReached, state, sentAt, lastError } = entry;
		if (state === "sent") {
			return m.panel_sent({ name, at: Temporal.PlainDateTime.from(sentAt!) });
		}
		if (state === "queued") return m.panel_queued({ name });
		if (state === "failed") {
			return m.panel_failed({ name, reason: errorText(lastError!) });
		}
		return (isReached ? m.panel_missing : WAITS_FOR[moment])({ name });
	}

	async function send() {
		outcome = undefined;
		isBusy = true;
		try {
			const { queued } = await actions.send({ protocolId });
			await load();
			outcome = queued > 0 ? "sent" : "failed";
		} catch {
			outcome = "failed";
		} finally {
			isBusy = false;
		}
	}
</script>

{#if loadFailed || targets.length > 0}
	<section
		class="mt-4 flex flex-col gap-2 rounded border border-border p-3"
		aria-labelledby="archive-title"
	>
		<h2 id="archive-title" class="text-base font-semibold">{m.title()}</h2>
		{#if loadFailed}
			<Alert kind="danger">{m.panel_load_failed()}</Alert>
		{:else}
			<Ul>
				{#each targets as entry (entry.id)}
					<Li>{stateOf(entry)}</Li>
				{/each}
			</Ul>
			{#if targets.some(({ isReached }) => isReached)}
				<div>
					<Button
						type="button"
						color="secondary"
						onclick={send}
						disabled={isBusy}
					>
						{m.panel_send()}
					</Button>
				</div>
				<P class="text-sm text-muted">{m.panel_send_hint()}</P>
			{/if}
		{/if}
		<div aria-live="polite">
			{#if outcome === "sent"}
				<P>{m.panel_send_done()}</P>
			{:else if outcome === "failed"}
				<Alert kind="danger">{m.panel_send_failed()}</Alert>
			{/if}
		</div>
	</section>
{/if}
