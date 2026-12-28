<!--
	The instance's calendar settings, in the admin settings: what happens to an event's calendar copies when the
	event is removed, and the shared accounts with their calendars. The shared calendar itself is chosen per meeting
	type. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Field,
		Heading,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import type { AccountView, ServiceView } from "./accounts.ts";
	import Accounts from "./Accounts.svelte";
	import { errorText } from "./errors.ts";
	import { m } from "./i18n.gen.js";

	const actions = usePluginActions("builtin:calendar");

	let removeMode = $state<"delete" | "cancel">("delete");
	let shared = $state<AccountView[]>([]);
	let services = $state<ServiceView[]>([]);
	let loaded = $state(false);
	let failed = $state(false);
	let notice = $state("");
	let failure = $state("");

	async function load(): Promise<void> {
		[{ removeMode }, shared, services] = await Promise.all([
			actions.settings({}),
			actions.sharedAccounts({}),
			actions.services({}),
		]);
	}

	onMount(async () => {
		try {
			await load();
		} catch {
			failed = true;
		} finally {
			loaded = true;
		}
	});

	/** Runs one change, then reloads and says what was done; a failure names its reason. */
	async function change(run: () => Promise<string>): Promise<boolean> {
		failure = "";
		notice = "";
		try {
			const done = await run();
			await load();
			notice = done;
			return true;
		} catch (error) {
			failure = errorText(error);
			return false;
		}
	}

	const saveSettings = () =>
		change(async () => {
			await actions.saveSettings({ removeMode });
			return m.admin_settings_saved();
		});
</script>

<Heading level={2}>{m.admin_heading()}</Heading>

{#if failed}
	<Alert kind="danger">{m.load_failed()}</Alert>
{:else if loaded}
	{#if failure !== ""}
		<Alert kind="danger">{failure}</Alert>
	{/if}
	<p role="status" aria-live="polite" class="text-sm">{notice}</p>

	<form
		class="flex flex-col gap-4"
		onsubmit={(event) => {
			event.preventDefault();
			void saveSettings();
		}}
	>
		<Field label={m.admin_remove_mode()}>
			<Select bind:value={removeMode}>
				<option value="delete">{m.admin_remove_delete()}</option>
				<option value="cancel">{m.admin_remove_cancel()}</option>
			</Select>
		</Field>
		<div>
			<Button type="submit" color="primary">{m.save_settings()}</Button>
		</div>
	</form>

	<Heading level={2}>{m.admin_shared_heading()}</Heading>
	<Accounts scope="shared" accounts={shared} {services} {change} />
{/if}
