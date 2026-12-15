<!--
	The instance's calendar settings, in the admin settings: what happens to an event's calendar copies when the
	event is removed, the shared calendar that receives events for everyone, and the shared CalDAV accounts (added,
	edited, removed) with the calendars that receive events. A removal is confirmed. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Checkbox,
		ConfirmDialog,
		Field,
		Heading,
		Input,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { errorText } from "./errors.ts";
	import { m } from "./i18n.gen.js";

	const actions = usePluginActions("builtin:calendar");

	type CalendarRow = { id: string; displayName: string; push: boolean };
	type SharedAccount = {
		id: string;
		label: string;
		serverUrl: string;
		username: string;
		calendars: CalendarRow[];
	};

	let removeMode = $state<"delete" | "cancel">("delete");
	let sharedCalendarId = $state("");
	let shared = $state<SharedAccount[]>([]);
	let receivers = $state<{ id: string; displayName: string }[]>([]);
	let loaded = $state(false);
	let failed = $state(false);
	let notice = $state("");
	let failure = $state("");

	let editing = $state("");
	let label = $state("");
	let serverUrl = $state("");
	let username = $state("");
	let password = $state("");
	let confirmRemove = $state<string | undefined>(undefined);

	async function load(): Promise<void> {
		const [settings, accounts, calendars] = await Promise.all([
			actions.settings({}),
			actions.sharedAccounts({}),
			actions.calendars({}),
		]);
		const current = settings as {
			removeMode: "delete" | "cancel";
			sharedCalendarId?: string;
		};
		removeMode = current.removeMode;
		sharedCalendarId = current.sharedCalendarId ?? "";
		shared = accounts as SharedAccount[];
		receivers = (
			calendars as {
				id: string;
				displayName: string;
				scope: string;
				push: boolean;
			}[]
		)
			.filter((item) => item.scope === "shared" && item.push)
			.map((item) => ({ id: item.id, displayName: item.displayName }));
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

	/** Runs one change, then reloads; the notice says it was done, a failure names its reason. */
	async function change(
		run: () => Promise<unknown>,
		done: string,
	): Promise<void> {
		failure = "";
		notice = "";
		try {
			await run();
			await load();
			notice = done;
		} catch (error) {
			failure = errorText(error);
		}
	}

	async function saveSettings(): Promise<void> {
		await change(
			() =>
				actions.saveSettings({
					removeMode,
					...(sharedCalendarId === "" ? {} : { sharedCalendarId }),
				}),
			m.admin_settings_saved(),
		);
	}

	function edit(account: SharedAccount): void {
		editing = account.id;
		label = account.label;
		serverUrl = account.serverUrl;
		username = account.username;
		password = "";
	}

	function resetForm(): void {
		editing = "";
		label = "";
		serverUrl = "";
		username = "";
		password = "";
	}

	async function saveAccount(): Promise<void> {
		await change(
			() =>
				actions.saveSharedAccount({
					...(editing === "" ? {} : { id: editing }),
					label,
					serverUrl,
					username,
					...(password === "" ? {} : { password }),
				}),
			m.admin_shared_saved(),
		);
		if (failure === "") resetForm();
	}

	async function removeAccount(id: string): Promise<void> {
		confirmRemove = undefined;
		await change(
			() => actions.deleteSharedAccount({ id }),
			m.admin_shared_removed(),
		);
		if (editing === id) resetForm();
	}

	async function setPush(calendar: CalendarRow, push: boolean): Promise<void> {
		await change(
			() => actions.setCalendar({ calendarId: calendar.id, push }),
			m.calendar_saved(),
		);
	}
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
		<Field label={m.admin_shared_calendar()}>
			<Select bind:value={sharedCalendarId}>
				<option value="">{m.admin_shared_calendar_none()}</option>
				<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the data is typed and loaded once, so the null path never runs -->
				{#each receivers as calendar (calendar.id)}
					<option value={calendar.id}>{calendar.displayName}</option>
				{/each}
				<!-- v8 ignore stop -->
			</Select>
		</Field>
		{#if receivers.length === 0}
			<P>{m.admin_shared_none()}</P>
		{/if}
		<div>
			<Button type="submit" color="primary">{m.save_settings()}</Button>
		</div>
	</form>

	<Heading level={2}>{m.admin_shared_heading()}</Heading>
	{#if shared.length === 0}
		<P>{m.admin_shared_none_accounts()}</P>
	{:else}
		<ul class="flex flex-col gap-4">
			{#each shared as account (account.id)}
				<li class="flex flex-col gap-2">
					<span class="font-medium">{account.label}</span>
					<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the data is typed and loaded once, so the null path never runs -->
					<span class="text-sm">{account.serverUrl} · {account.username}</span>
					<!-- v8 ignore stop -->
					<div class="flex flex-wrap gap-2">
						<Button type="button" onclick={() => edit(account)}>
							{m.account_edit({ label: account.label })}
						</Button>
						<Button
							type="button"
							color="danger"
							onclick={() => (confirmRemove = account.id)}
						>
							{m.account_delete()}
						</Button>
					</div>
					<ul class="flex flex-col gap-2 pl-4">
						{#each account.calendars as calendar (calendar.id)}
							<li>
								<Checkbox
									checked={calendar.push}
									onchange={(event) =>
										setPush(
											calendar,
											(event.currentTarget as HTMLInputElement).checked,
										)}
								>
									<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the data is typed and loaded once, so the null path never runs -->
									{calendar.displayName}: {m.admin_shared_calendar_push()}
									<!-- v8 ignore stop -->
								</Checkbox>
							</li>
						{/each}
					</ul>
				</li>
			{/each}
		</ul>
	{/if}

	<form
		class="flex flex-col gap-4"
		onsubmit={(event) => {
			event.preventDefault();
			void saveAccount();
		}}
		novalidate
	>
		<Heading level={3}>
			{editing === "" ? m.admin_shared_add() : m.account_edit({ label })}
		</Heading>
		<Field label={m.account_label()}>
			<Input bind:value={label} required />
		</Field>
		<Field label={m.account_server()} hint={m.account_server_hint()}>
			<Input type="url" bind:value={serverUrl} required />
		</Field>
		<Field label={m.account_username()}>
			<Input bind:value={username} required />
		</Field>
		<Field
			label={m.account_password()}
			hint={editing === "" ? undefined : m.account_password_keep()}
		>
			<Input type="password" bind:value={password} autocomplete="off" />
		</Field>
		<div>
			<Button type="submit" color="primary">{m.account_save()}</Button>
		</div>
	</form>

	{#if confirmRemove !== undefined}
		{@const target = confirmRemove}
		<ConfirmDialog
			title={m.account_delete_title()}
			confirmLabel={m.account_delete_confirm()}
			danger
			onconfirm={() => void removeAccount(target)}
			onabort={() => (confirmRemove = undefined)}
		>
			<P>{m.account_delete_body()}</P>
		</ConfirmDialog>
	{/if}
{/if}
