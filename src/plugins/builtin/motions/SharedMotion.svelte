<!-- One motion by its number, for another plugin's page (`MotionCard` of the client exports). Needs JavaScript. -->
<script lang="ts">
	import { Replaceable, usePluginActions } from "@tingbok/plugin-sdk/client";
	import { A, Alert, P } from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import { m } from "./i18n.gen.js";
	import MotionDetails from "./MotionDetails.svelte";

	const { id }: { id: string } = $props();

	const actions = usePluginActions("builtin:motions");
	type Answer = Awaited<ReturnType<typeof actions.get>>;

	let answer = $state.raw<Answer | undefined>();
	let failed = $state(false);

	// The answer of the latest request is the one shown.
	let generation = 0;
	async function load(wanted: string) {
		const mine = ++generation;
		answer = undefined;
		failed = false;
		try {
			const found = await actions.get({ id: wanted });
			if (mine === generation) answer = found;
		} catch {
			if (mine === generation) failed = true;
		}
	}
	$effect(() => {
		const wanted = id;
		untrack(() => void load(wanted));
	});

	const title = $derived(m.motion_name({ id }));
</script>

<section
	class="space-y-1 rounded border border-border p-2 text-sm"
	aria-label={title}
>
	<p>
		<strong>
			<A standalone href={`/x/builtin/motions/${id}`}>{title}</A>
		</strong>
	</p>
	<noscript><p>{m.noscript()}</p></noscript>
	{#if failed}
		<Alert kind="danger">{m.failed()}</Alert>
	{:else if answer === undefined}
		<P role="status">{m.loading()}</P>
	{:else if answer.motion === undefined}
		<Alert kind="info">{m.detail_missing()}</Alert>
	{:else}
		<Replaceable
			key="builtin:motions/MotionCard"
			component={MotionDetails}
			props={{ motion: answer.motion, people: answer.people }}
		/>
	{/if}
</section>
