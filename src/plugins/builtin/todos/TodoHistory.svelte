<!--
	A todo's history next to where it is listed: the protocols it appears in and what was changed outside of
	them, loaded when it is opened.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Button, P, Popover } from "@tingbok/plugin-sdk/ui";
	import ChangeList from "./ChangeList.svelte";
	import { m } from "./i18n.gen.js";
	import PlaceList from "./PlaceList.svelte";

	const { id }: { id: string } = $props();

	const actions = usePluginActions("builtin:todos");
	let found = $state.raw<Awaited<ReturnType<typeof actions.get>> | undefined>();
	let failed = $state(false);

	async function load() {
		failed = false;
		try {
			found = await actions.get({ id });
		} catch {
			failed = true;
		}
	}
</script>

<Popover label={m.history_of({ id })}>
	{#snippet trigger(attributes)}
		<Button
			{...attributes}
			color="secondary"
			onclick={load}
			aria-label={m.history_of({ id })}
		>
			{m.history()}
		</Button>
	{/snippet}
	<div class="max-h-80 max-w-sm overflow-auto" aria-live="polite">
		{#if failed}
			<P>{m.failed()}</P>
		{:else if found === undefined}
			<P>{m.loading()}</P>
		{:else}
			<PlaceList places={found.places} />
			{#if found.changes.length > 0}
				<p class="mt-2 text-sm font-medium">{m.changes_title()}</p>
				<ChangeList changes={found.changes} />
			{/if}
		{/if}
	</div>
</Popover>
