<!-- "Print decision sheet" under a saved motion, while the person may print. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Button, P } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { MOTION_ID } from "./block.ts";
	import { m } from "./i18n.gen.js";

	const {
		protocolId,
		attributes,
	}: {
		protocolId: string;
		attributes: Readonly<Record<string, unknown>>;
	} = $props();

	const actions = usePluginActions("builtin:motions");
	const id = $derived(
		typeof attributes.id === "string" && MOTION_ID.test(attributes.id)
			? attributes.id
			: undefined,
	);

	let printable = $state(false);
	let outcome = $state<"queued" | "failed" | undefined>();
	let busy = $state(false);

	onMount(async () => {
		// A printer that cannot be asked offers no action.
		printable = await actions
			.printable({})
			.then((found) => found.printable)
			.catch(() => false);
	});

	async function print() {
		busy = true;
		outcome = undefined;
		try {
			const found = await actions.print({ protocolId, id: id! });
			outcome = found.queued ? "queued" : "failed";
		} catch {
			outcome = "failed";
		} finally {
			busy = false;
		}
	}
</script>

{#if printable && id}
	<div class="flex flex-wrap items-center gap-2">
		<Button type="button" color="secondary" disabled={busy} onclick={print}>
			{m.print_sheet({ id })}
		</Button>
		{#if outcome === "queued"}
			<P role="status">{m.print_queued()}</P>
		{:else if outcome === "failed"}
			<Alert kind="danger">{m.print_failed()}</Alert>
		{/if}
	</div>
{/if}
