<!-- Tells an admin whether reminders can work at all; the settings themselves are the generated form. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, P } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";

	const actions = usePluginActions("builtin:todos");
	type Status = Awaited<ReturnType<typeof actions.status>>;

	let status = $state.raw<Status | undefined>();
	let failed = $state(false);

	onMount(async () => {
		try {
			status = await actions.status({});
		} catch {
			failed = true;
		}
	});
</script>

{#if failed}
	<Alert kind="danger">{m.failed()}</Alert>
{:else if status === undefined}
	<P role="status">{m.loading()}</P>
{:else if !status.people}
	<Alert kind="warning">{m.assignees_off()}</Alert>
{:else if !status.mail}
	<Alert kind="warning">{m.reminders_no_mail()}</Alert>
{:else}
	<P>{m.reminders_on()}</P>
{/if}
