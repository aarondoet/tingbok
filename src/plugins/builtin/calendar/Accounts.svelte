<!--
	The calendar accounts of one owner (a user's own, or the shared ones of the instance) with the switches of their
	calendars, and the form that adds or changes one. The form asks for what the chosen service needs; a service with a
	sign-in page of its own is connected there, and the address of this page then says how that went. A removal is
	confirmed. Needs JavaScript.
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
	import type {
		AccountView,
		CalendarView,
		ServiceView as Service,
	} from "./accounts.ts";
	import { m } from "./i18n.gen.js";

	type Props = {
		scope: "user" | "shared";
		accounts: AccountView[];
		services: Service[];
		/** Runs a change, loads everything again and announces the text it answers; false when it was refused. */
		change: (run: () => Promise<string>) => Promise<boolean>;
	};
	let { scope, accounts, services, change }: Props = $props();

	const actions = usePluginActions("builtin:calendar");
	const shared = $derived(scope === "shared");

	/** How a sign-in at the page of a service went, when somebody comes back from there. */
	const connected =
		new URLSearchParams(location.search).get("calendar-account") ?? "";
	const problems: Record<string, () => string> = {
		expired: m.account_connect_expired,
		failed: m.account_connect_failed,
	};

	// The account being changed, or none for a new one.
	let editing = $state<AccountView>();
	let provider = $state("");
	let label = $state("");
	let fields = $state<Record<string, string>>({});
	let removing = $state<AccountView>();

	const service = $derived(
		services.find((item) => item.key === (editing?.provider ?? provider)) ??
			services[0],
	);

	function edit(account?: AccountView): void {
		editing = account;
		label = account?.label ?? "";
		fields = Object.fromEntries(
			(account?.values ?? []).map(({ id, value }) => [id, value]),
		);
	}

	/** What the form says, with the fields of the chosen service only. */
	const typed = ({ key, fields: asked }: Service) => ({
		...(editing === undefined ? {} : { id: editing.id }),
		provider: key,
		fields: Object.fromEntries(asked.map(({ id }) => [id, fields[id] ?? ""])),
	});

	/** Asks the service for the calendars of the account, without saving it. */
	const test = (chosen: Service) =>
		change(async () => {
			const input = typed(chosen);
			const { calendars } = await (shared
				? actions.testSharedAccount(input)
				: actions.testAccount(input));
			return m.account_tested({ count: calendars.length });
		});

	async function save(chosen: Service): Promise<void> {
		const saved = await change(async () => {
			const input = { ...typed(chosen), label };
			await (shared
				? actions.saveSharedAccount(input)
				: actions.saveAccount(input));
			return shared ? m.admin_shared_saved() : m.account_saved();
		});
		if (saved) edit();
	}

	/** Leaves for the page of the service, which sends the person back here. */
	const signIn = (chosen: Service) =>
		change(async () => {
			const input = { ...typed(chosen), label };
			const { url } = await (shared
				? actions.signInShared(input)
				: actions.signIn(input));
			open(url, "_self");
			return "";
		});

	async function remove(account: AccountView): Promise<void> {
		removing = undefined;
		const { id } = account;
		await change(async () => {
			await (shared
				? actions.deleteSharedAccount({ id })
				: actions.deleteAccount({ id }));
			return shared ? m.admin_shared_removed() : m.account_removed();
		});
		if (editing?.id === id) edit();
	}

	const setFlags = (
		{ id: calendarId }: CalendarView,
		flags: { pull?: boolean; push?: boolean; isDefault?: boolean },
	) =>
		change(async () => {
			await actions.setCalendar({ calendarId, ...flags });
			return m.calendar_saved();
		});
</script>

{#if connected === "connected"}
	<Alert kind="success">{m.account_connected()}</Alert>
{:else if problems[connected] !== undefined}
	<Alert kind="danger">{problems[connected]()}</Alert>
{/if}

{#if accounts.length === 0}
	<P>{shared ? m.admin_shared_none_accounts() : m.accounts_none()}</P>
{:else}
	<ul class="flex flex-col gap-4">
		{#each accounts as account (account.id)}
			<li class="flex flex-col gap-2">
				<span class="font-medium">{account.label}</span>
				<span class="text-sm">
					{account.values.map(({ value }) => value).join(" · ")}
				</span>
				{#if !account.available}
					<Alert kind="warning">{m.service_off()}</Alert>
				{/if}
				<div class="flex flex-wrap gap-2">
					{#if account.available}
						<Button type="button" onclick={() => edit(account)}>
							{m.account_edit({ label: account.label })}
						</Button>
					{/if}
					<Button
						type="button"
						color="danger"
						onclick={() => (removing = account)}
					>
						{m.account_delete()}
					</Button>
				</div>
				<ul class="flex flex-col gap-2 pl-4">
					{#each account.calendars as calendar (calendar.id)}
						<li>
							<div
								role="group"
								aria-label={m.calendar_flags({ name: calendar.displayName })}
								class="flex flex-wrap items-center gap-3"
							>
								<span>{calendar.displayName}</span>
								<Checkbox
									checked={calendar.pull}
									onchange={(event) =>
										setFlags(calendar, {
											pull: (event.currentTarget as HTMLInputElement).checked,
										})}
								>
									{m.calendar_pull()}
								</Checkbox>
								<Checkbox
									checked={calendar.push}
									onchange={(event) =>
										setFlags(calendar, {
											push: (event.currentTarget as HTMLInputElement).checked,
										})}
								>
									{m.calendar_push()}
								</Checkbox>
								{#if calendar.isDefault}
									<span class="text-sm font-medium">
										{m.calendar_default()}
									</span>
								{:else if calendar.push && !shared}
									<Button
										type="button"
										onclick={() => setFlags(calendar, { isDefault: true })}
									>
										{m.calendar_make_default()}
									</Button>
								{/if}
							</div>
						</li>
					{/each}
				</ul>
			</li>
		{/each}
	</ul>
{/if}

{#if service !== undefined}
	{const chosen = $derived(service)}
	{const leaves = $derived(chosen.signIn && editing === undefined)}
	<form
		class="flex flex-col gap-4"
		onsubmit={(event) => {
			event.preventDefault();
			void (leaves ? signIn(chosen) : save(chosen));
		}}
		novalidate
	>
		<Heading level={3}>
			{#if editing !== undefined}
				{m.account_edit({ label: editing.label })}
			{:else}
				{shared ? m.admin_shared_add() : m.account_add()}
			{/if}
		</Heading>
		{#if editing === undefined && services.length > 1}
			<Field label={m.account_service()}>
				<Select
					bind:value={
						() => chosen.key,
						(key) => {
							provider = key;
						}
					}
				>
					<!-- v8 ignore start -- the fallback and update check the compiler adds to each option: the services come typed from the server -->
					{#each services as { key, label: name } (key)}
						<option value={key}>{name}</option>
					{/each}
					<!-- v8 ignore stop -->
				</Select>
			</Field>
		{/if}
		<Field label={m.account_label()}>
			<Input bind:value={label} required />
		</Field>
		{#each chosen.fields as field (field.id)}
			{const secret = $derived(field.type === "secret")}
			<Field
				label={field.required
					? field.label
					: m.account_optional({ label: field.label })}
				hint={secret && editing !== undefined
					? m.account_secret_keep()
					: field.hint}
			>
				<Input
					type={field.type === "secret" ? "password" : field.type}
					autocomplete="off"
					required={field.required}
					bind:value={
						() => fields[field.id] ?? "",
						(value) => {
							fields[field.id] = value;
						}
					}
				/>
			</Field>
		{/each}
		{#if leaves}
			<P>{m.account_sign_in_hint({ service: chosen.label })}</P>
		{/if}
		<div class="flex flex-wrap gap-2">
			{#if leaves}
				<Button type="submit" color="primary">
					{m.account_sign_in({ service: chosen.label })}
				</Button>
			{:else}
				<Button type="button" onclick={() => void test(chosen)}>
					{m.account_test()}
				</Button>
				{#if chosen.signIn}
					<Button type="button" onclick={() => void signIn(chosen)}>
						{m.account_sign_in_again({ service: chosen.label })}
					</Button>
				{/if}
				<Button type="submit" color="primary">{m.account_save()}</Button>
			{/if}
			{#if editing !== undefined}
				<Button type="button" onclick={() => edit()}>
					{m.account_cancel()}
				</Button>
			{/if}
		</div>
	</form>
{/if}

{#if removing !== undefined}
	{const target = $derived(removing)}
	<ConfirmDialog
		title={m.account_delete_title()}
		confirmLabel={m.account_delete_confirm()}
		danger
		onconfirm={() => void remove(target)}
		onabort={() => (removing = undefined)}
	>
		<P>{m.account_delete_body()}</P>
	</ConfirmDialog>
{/if}
