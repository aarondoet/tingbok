<!-- A todo's history next to where it is listed: the protocols it appears in, loaded when first opened. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Button, P, Popover } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import PlaceList from "./PlaceList.svelte";
	import type { PlaceDto } from "./server.ts";

	const { id }: { id: string } = $props();

	const actions = usePluginActions("builtin:todos");
	let places = $state.raw<readonly PlaceDto[] | undefined>();
	let failed = $state(false);

	async function load() {
		failed = false;
		try {
			places = (await actions.get({ id })).places;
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
		{:else if places === undefined}
			<P>{m.loading()}</P>
		{:else}
			<PlaceList {places} />
		{/if}
	</div>
</Popover>
