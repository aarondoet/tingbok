<!--
	The signatures of a published protocol, below its text. Whoever may sign it does so here; an editor asks for
	signatures of a protocol that was published before its meeting type needed any.
-->
<script lang="ts">
	import type { SlotProps } from "@tingbok/plugin-sdk";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		Alert,
		Button,
		ConfirmDialog,
		type ConfirmationSnippet,
		Li,
		P,
		requestConfirmation,
		Ul,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount, tick } from "svelte";
	import { m } from "./i18n.gen.js";
	import Overview from "./Overview.svelte";
	import { PANEL_ID } from "./paths.ts";
	import SignForm from "./SignForm.svelte";

	const { protocolId, status, canEdit }: SlotProps["protocol.view.footer"] =
		$props();

	const actions = usePluginActions("tingbok:signatures");
	type Found = Awaited<ReturnType<typeof actions.panel>>;
	let found = $state.raw<Found>();
	let failed = $state(false);
	let problem = $state("");
	let isBusy = $state(false);
	let section = $state<HTMLElement>();

	const load = async () => {
		found = await actions.panel({ protocolId });
	};
	onMount(async () => {
		if (status !== "published") return;
		await load().catch(() => (failed = true));
		// The panel was not there yet when the browser looked for the place in the address.
		await tick();
		if (location.hash === `#${PANEL_ID}`) section?.scrollIntoView();
	});

	const hasContent = $derived(
		failed ||
			(found !== undefined &&
				(found.view !== undefined ||
					found.voided !== undefined ||
					found.mayRequest)),
	);

	async function ask() {
		if (!(await requestConfirmation(confirmAsk, undefined))) return;
		problem = "";
		isBusy = true;
		try {
			const { done } = await actions.ask({ protocolId });
			if (!done) problem = m.ask_failed();
			await load();
		} catch {
			problem = m.ask_failed();
		} finally {
			isBusy = false;
		}
	}
</script>

{#snippet confirmAsk({
	confirm,
	abort,
}: Parameters<ConfirmationSnippet<undefined>>[0])}
	<ConfirmDialog
		title={m.ask_title()}
		confirmLabel={m.ask_button()}
		onconfirm={confirm}
		onabort={abort}
	>
		<P>{m.ask_body()}</P>
	</ConfirmDialog>
{/snippet}

{#if hasContent}
	<section
		bind:this={section}
		id={PANEL_ID}
		class="mt-4 flex flex-col gap-2 rounded border border-border p-3"
		aria-labelledby="signatures-title"
	>
		<h2 id="signatures-title" class="text-base font-semibold">
			{m.heading_signatures()}
		</h2>
		{#if failed}
			<Alert kind="danger">{m.load_failed()}</Alert>
		{/if}
		{#if found?.voided !== undefined}
			<Alert kind="warning" title={m.void_title()}>
				<P>
					{m.void_body({ at: Temporal.PlainDateTime.from(found.voided.at) })}
				</P>
				<Ul>
					{#each found.voided.signatures as { role, name, at } (role)}
						<Li>
							{m.void_entry({
								role,
								name: name ?? m.name_removed(),
								at: Temporal.PlainDateTime.from(at),
							})}
						</Li>
					{/each}
				</Ul>
			</Alert>
		{/if}
		{#if found?.view !== undefined}
			<Overview view={found.view} slug={found.slug!} />
			{#if canEdit}
				<P class="text-sm text-muted">{m.final_note()}</P>
			{/if}
			<SignForm view={found.view} slug={found.slug!} reload={load} />
		{/if}
		{#if found?.mayRequest}
			<P>{m.ask_intro()}</P>
			<div>
				<Button type="button" onclick={ask} disabled={isBusy}>
					{m.ask_button()}
				</Button>
			</div>
		{/if}
		<div aria-live="polite">
			{#if problem !== ""}
				<Alert kind="danger">{problem}</Alert>
			{/if}
		</div>
	</section>
{/if}
