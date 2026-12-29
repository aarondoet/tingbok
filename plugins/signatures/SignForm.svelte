<!--
	Signs a protocol, for somebody in the people group of an open role: first they sign in again, then they sign. The
	server checks everything again.
-->
<script lang="ts">
	import { confirmPath } from "@tingbok/plugin-sdk/auth";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		A,
		Alert,
		Button,
		ConfirmDialog,
		type ConfirmationSnippet,
		Field,
		P,
		requestConfirmation,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import type { ProtocolView } from "./actions.ts";
	import { signWithCertificate } from "./certificate-sign.ts";
	import { m } from "./i18n.gen.js";
	import { signProblem } from "./labels.ts";
	import { protocolPage, publishedPath } from "./paths.ts";

	type Props = {
		view: ProtocolView;
		slug: string;
		reload: () => Promise<void>;
	};
	const { view, slug, reload }: Props = $props();

	const actions = usePluginActions("tingbok:signatures");
	let chosen = $state<string>();
	let problem = $state("");
	let isDone = $state(false);
	let isBusy = $state(false);

	const own = $derived(view.state === "open" ? view.own : undefined);
	const roles = $derived(
		view.roles.filter(({ id }) => own?.roles.includes(id) === true),
	);
	const role = $derived(roles.find(({ id }) => id === chosen) ?? roles[0]);

	async function sign() {
		const { id: roleId, name } = role!;
		if (!(await requestConfirmation(confirmSign, name))) return;
		problem = "";
		isBusy = true;
		try {
			const input = { requestId: view.requestId, roleId };
			const failed = (
				view.level === "advanced"
					? await signWithCertificate(actions, input)
					: await actions.sign(input)
			).problem;
			isDone = failed === undefined;
			if (failed !== undefined) problem = signProblem(failed);
			await reload();
		} catch {
			problem = m.sign_failed();
		} finally {
			isBusy = false;
		}
	}
</script>

{#snippet confirmSign({
	confirm,
	abort,
	data: name,
}: Parameters<ConfirmationSnippet<string>>[0])}
	<ConfirmDialog
		title={m.sign_title({ role: name })}
		confirmLabel={m.sign_button({ role: name })}
		onconfirm={confirm}
		onabort={abort}
	>
		<P>
			{view.level === "advanced" ? m.sign_body_advanced() : m.sign_body()}
		</P>
	</ConfirmDialog>
{/snippet}

{#if own !== undefined && role !== undefined}
	<h3 class="font-semibold">{m.sign_heading()}</h3>
	{#if !own.mayRead}
		<Alert kind="warning">{m.sign_no_read()}</Alert>
	{:else}
		<P>{m.sign_read()}</P>
		<P class="flex flex-wrap gap-2">
			<A standalone href={publishedPath(slug, "public")}>
				{m.sign_file_public()}
			</A>
			{#if view.internalHash !== undefined}
				<A standalone href={publishedPath(slug, "internal")}>
					{m.sign_file_internal()}
				</A>
			{/if}
		</P>
		{#if view.internalHash !== undefined}
			<P>{m.sign_both()}</P>
		{/if}
		{#if own.confirmedUntil === undefined}
			<P>{m.sign_confirm_hint()}</P>
			<P>
				<A standalone href={confirmPath(protocolPage(slug))}>
					{m.sign_confirm()}
				</A>
			</P>
		{:else}
			<P>
				{m.sign_until({ at: Temporal.PlainDateTime.from(own.confirmedUntil) })}
			</P>
			{#if roles.length > 1}
				<Field label={m.sign_role()}>
					<Select
						value={role.id}
						onchange={({ currentTarget }) => (chosen = currentTarget.value)}
					>
						{#each roles as { id, name } (id)}
							<!-- Spread: Svelte would add a fallback for an empty value that never occurs. -->
							<option {...{ value: id }}>{name}</option>
						{/each}
					</Select>
				</Field>
			{/if}
			<div>
				<Button type="button" onclick={sign} disabled={isBusy}>
					{m.sign_button({ role: role.name })}
				</Button>
			</div>
		{/if}
	{/if}
{/if}
<div aria-live="polite">
	{#if problem !== ""}
		<Alert kind="danger">{problem}</Alert>
	{:else if isDone}
		<P>{m.sign_done()}</P>
	{/if}
</div>
