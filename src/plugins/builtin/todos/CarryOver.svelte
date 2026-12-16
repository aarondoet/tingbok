<!--
	"Insert open todos from earlier protocols": asks which agenda item to put them under, then appends them as
	task lines. Offered to readers who may edit the protocol.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Field,
		Modal,
		P,
		Select,
		toast,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";

	const {
		protocolId,
		oninserted,
	}: { protocolId: string; oninserted: () => void } = $props();

	const actions = usePluginActions("builtin:todos");
	type Options = Awaited<ReturnType<typeof actions.carryOptions>>;

	let open = $state(false);
	let options = $state.raw<Options | undefined>();
	let anchor = $state("");
	let busy = $state(false);
	let failed = $state(false);

	async function ask() {
		options = undefined;
		failed = false;
		open = true;
		try {
			options = await actions.carryOptions({ protocolId });
			anchor = options.agenda[0]?.anchor ?? "";
		} catch {
			failed = true;
		}
	}

	async function insert() {
		busy = true;
		failed = false;
		try {
			const { added } = await actions.carryOver({ protocolId, anchor });
			open = false;
			toast(m.carry_done({ count: added }), "success");
			oninserted();
		} catch {
			failed = true;
		} finally {
			busy = false;
		}
	}
</script>

<Button color="secondary" onclick={ask}>{m.carry_open()}</Button>

<Modal bind:open title={m.carry_title()}>
	{#if failed}
		<Alert kind="danger">{m.carry_failed()}</Alert>
	{/if}
	{#if options === undefined}
		{#if !failed}<P role="status">{m.loading()}</P>{/if}
	{:else if options.count === 0 || options.agenda.length === 0}
		<P>{m.carry_none()}</P>
	{:else}
		<P>{m.carry_count({ count: options.count })}</P>
		<Field label={m.carry_item()}>
			<Select bind:value={anchor}>
				<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the data is typed and loaded once, so the null path never runs -->
				{#each options.agenda as item (item.anchor)}
					<option value={item.anchor}>{item.title}</option>
				{/each}
				<!-- v8 ignore stop -->
			</Select>
		</Field>
	{/if}
	{#snippet footer()}
		<Button color="secondary" onclick={() => (open = false)}>
			{m.carry_cancel()}
		</Button>
		{#if options && options.count > 0 && options.agenda.length > 0}
			<Button disabled={busy} onclick={insert}>{m.carry_confirm()}</Button>
		{/if}
	{/snippet}
</Modal>
