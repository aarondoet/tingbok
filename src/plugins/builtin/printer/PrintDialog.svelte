<!--
	The print dialog of a protocol: the printer, the copies, the sides and the colour, and the version to
	print (the internal one only where the protocol has one; the server refuses it for a reader without
	the internal rights). The job is queued on the server; this dialog shows whether it was.
	Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Field,
		Input,
		Modal,
		Radio,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";

	const {
		protocolId,
		hasInternal,
		onclose,
	}: { protocolId: string; hasInternal: boolean; onclose: () => void } =
		$props();

	const actions = usePluginActions("builtin:printer");

	type Printer = { id: string; name: string; isDefault: boolean };

	let open = $state(true);
	let printers = $state<Printer[]>([]);
	let loaded = $state(false);
	let printerId = $state("");
	let copies = $state("1");
	let sides = $state<
		"one-sided" | "two-sided-long-edge" | "two-sided-short-edge"
	>("one-sided");
	let colorMode = $state<"color" | "monochrome">("color");
	let version = $state<"public" | "internal">("public");
	let busy = $state(false);
	let queued = $state(false);
	let error = $state("");

	onMount(() => {
		actions
			.printers({})
			.then((list) => {
				printers = list;
				printerId =
					list.find((printer) => printer.isDefault)?.id ?? list[0]?.id ?? "";
			})
			.catch(() => {
				error = m.print_no_printer();
			})
			.finally(() => {
				loaded = true;
			});
	});

	/** The stated error for a refusal: a known code has its own text, anything else shows its reason. */
	function reasonOf(caught: unknown): string {
		const code = caught instanceof Error ? caught.message : String(caught);
		return code === "printer-unknown"
			? m.print_no_printer()
			: m.print_error({ reason: code });
	}

	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		busy = true;
		error = "";
		try {
			await actions.print({
				protocolId,
				printerId,
				version,
				options: {
					copies: Math.max(1, Math.trunc(Number(copies))),
					sides,
					colorMode,
				},
			});
			queued = true;
		} catch (caught) {
			error = reasonOf(caught);
		} finally {
			busy = false;
		}
	}

	function close(): void {
		open = false;
		onclose();
	}
</script>

<Modal bind:open title={m.print_dialog_title()} onclose={close}>
	{#if queued}
		<Alert kind="success">
			<p>{m.print_queued()}</p>
		</Alert>
	{:else}
		<form class="flex flex-col gap-4" onsubmit={submit}>
			{#if error}
				<Alert kind="danger">
					<p role="alert">{error}</p>
				</Alert>
			{/if}
			{#if loaded && printers.length === 0}
				<Alert kind="warning">
					<p>{m.print_no_printer()}</p>
				</Alert>
			{/if}
			<Field label={m.print_printer()}>
				<Select bind:value={printerId} disabled={printers.length === 0}>
					<!-- v8 ignore start -- generated update check of each option value: the printer list is loaded once, so an option is never re-rendered with the same value -->
					{#each printers as printer (printer.id)}
						<option value={printer.id + ""}>{printer.name}</option>
					{/each}
					<!-- v8 ignore stop -->
				</Select>
			</Field>
			<Field label={m.print_copies()}>
				<Input type="number" min="1" max="100" bind:value={copies} />
			</Field>
			<Field label={m.print_sides()} group>
				<div class="flex flex-col gap-2">
					<Radio bind:group={sides} value="one-sided" name="sides">
						{m.sides_one_sided()}
					</Radio>
					<Radio bind:group={sides} value="two-sided-long-edge" name="sides">
						{m.sides_long_edge()}
					</Radio>
					<Radio bind:group={sides} value="two-sided-short-edge" name="sides">
						{m.sides_short_edge()}
					</Radio>
				</div>
			</Field>
			<Field label={m.print_color()} group>
				<div class="flex flex-col gap-2">
					<Radio bind:group={colorMode} value="color" name="color">
						{m.color_color()}
					</Radio>
					<Radio bind:group={colorMode} value="monochrome" name="color">
						{m.color_monochrome()}
					</Radio>
				</div>
			</Field>
			{#if hasInternal}
				<Field label={m.print_version()} group>
					<div class="flex flex-col gap-2">
						<Radio bind:group={version} value="public" name="version">
							{m.version_public()}
						</Radio>
						<Radio bind:group={version} value="internal" name="version">
							{m.version_internal()}
						</Radio>
					</div>
				</Field>
			{/if}
			<div class="flex justify-end gap-2">
				<Button type="button" color="secondary" onclick={close}>
					{m.print_cancel()}
				</Button>
				<Button
					type="submit"
					disabled={busy || printers.length === 0 || printerId === ""}
				>
					{m.print_submit()}
				</Button>
			</div>
		</form>
	{/if}
</Modal>
