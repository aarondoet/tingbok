<!-- The todos of a protocol in its sidebar, with the carry-over for those who may edit it. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, P } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import CarryOver from "./CarryOver.svelte";
	import { m } from "./i18n.gen.js";
	import type { TodoDto } from "./server.ts";
	import TodoList from "./TodoList.svelte";

	const {
		protocolId,
		canEdit = false,
	}: { protocolId: string; typeId?: string; canEdit?: boolean } = $props();

	const actions = usePluginActions("builtin:todos");
	let todos = $state.raw<readonly TodoDto[] | undefined>();
	let failed = $state(false);

	async function load() {
		failed = false;
		try {
			todos = (await actions.ofProtocol({ protocolId })).todos;
		} catch {
			failed = true;
		}
	}
	onMount(load);
</script>

<section
	class="space-y-2 rounded border border-border p-3"
	aria-labelledby="protocol-todos-title"
>
	<h2 id="protocol-todos-title" class="text-sm font-semibold">
		{m.panel_title()}
	</h2>
	<noscript><p class="text-sm">{m.noscript()}</p></noscript>
	{#if failed}
		<Alert kind="danger">{m.failed()}</Alert>
	{:else if todos === undefined}
		<P role="status">{m.loading()}</P>
	{:else}
		<TodoList
			{todos}
			empty={m.list_empty_protocol()}
			label={m.panel_title()}
			compact
		/>
	{/if}
	{#if canEdit}
		<CarryOver {protocolId} oninserted={load} />
	{/if}
</section>
