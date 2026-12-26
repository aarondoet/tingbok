<!--
	The user's calendar settings, in their settings: their CalDAV accounts (added, tested, edited, removed), the
	calendars of each account (which receive events, and which is the default) and, for each kind of event other
	plugins send, whether the user receives it and into which calendar. A removal is confirmed. Needs JavaScript.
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

	type CalendarRow = {
		id: string;
		displayName: string;
		href: string;
		pull: boolean;
		push: boolean;
		isDefault: boolean;
	};
	type AccountRow = {
		id: string;
		label: string;
		serverUrl: string;
		username: string;
		calendars: CalendarRow[];
	};
	type KindRow = {
		key: string;
		label: string;
		enabled: boolean;
		calendarId?: string;
	};

	let accounts = $state<AccountRow[]>([]);
	let kinds = $state<KindRow[]>([]);
	let writable = $state<{ id: string; displayName: string }[]>([]);
	let loaded = $state(false);
	let failed = $state(false);
	let notice = $state("");
	let failure = $state("");

	// The account form: `editing` is the account being changed, or empty for a new one.
	let editing = $state("");
	let label = $state("");
	let serverUrl = $state("");
	let username = $state("");
	let password = $state("");
	let confirmRemove = $state<string | undefined>(undefined);

	// The calendar feed: whether a link exists, the new links while they are shown (once), and the confirmation.
	let feed = $state<{ active: boolean }>({ active: false });
	let shownLinks = $state<{ url: string; webcalUrl: string } | undefined>(
		undefined,
	);
	let confirmFeed = $state<"rotate" | "off" | undefined>(undefined);

	async function load(): Promise<void> {
		const [mine, choices, calendars, status] = await Promise.all([
			actions.accounts({}),
			actions.sourceKinds({}),
			actions.calendars({}),
			actions.feedStatus({}),
		]);
		feed = status as { active: boolean };
		accounts = mine as AccountRow[];
		kinds = (
			choices as {
				key: string;
				label: string;
				enabled: boolean;
				calendarId?: string;
			}[]
		).map((choice) => ({
			key: choice.key,
			label: choice.label,
			enabled: choice.enabled,
			...(choice.calendarId === undefined
				? {}
				: { calendarId: choice.calendarId }),
		}));
		writable = (
			calendars as { id: string; displayName: string; push: boolean }[]
		)
			.filter((item) => item.push)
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

	/** Runs one change, then reloads the settings; a failure is shown as the reason. */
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

	function edit(account: AccountRow): void {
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

	/** Checks the server with the form's values, without saving them, and reports the calendars it found. */
	async function test(): Promise<void> {
		failure = "";
		notice = "";
		try {
			const found = (await actions.testAccount({
				serverUrl,
				username,
				password,
				...(editing === "" ? {} : { accountId: editing }),
			})) as { calendars: unknown[] };
			notice = m.account_tested({ count: found.calendars.length });
		} catch (error) {
			failure = errorText(error);
		}
	}

	async function save(): Promise<void> {
		await change(
			() =>
				actions.saveAccount({
					...(editing === "" ? {} : { id: editing }),
					label,
					serverUrl,
					username,
					...(password === "" ? {} : { password }),
				}),
			m.account_saved(),
		);
		if (failure === "") resetForm();
	}

	async function removeAccount(id: string): Promise<void> {
		confirmRemove = undefined;
		await change(() => actions.deleteAccount({ id }), m.account_removed());
		if (editing === id) resetForm();
	}

	async function setFlags(
		calendar: CalendarRow,
		flags: { pull?: boolean; push?: boolean; isDefault?: boolean },
	) {
		await change(
			() => actions.setCalendar({ calendarId: calendar.id, ...flags }),
			m.calendar_saved(),
		);
	}

	async function saveKind(kind: KindRow): Promise<void> {
		await change(
			() =>
				actions.saveSourceKind({
					key: kind.key,
					enabled: kind.enabled,
					...(kind.calendarId === undefined || kind.calendarId === ""
						? {}
						: { calendarId: kind.calendarId }),
				}),
			m.kind_saved(),
		);
	}
	/** Creates the feed link, or rotates it: the new links are shown once, and the old one stops working. */
	async function newFeedLink(): Promise<void> {
		confirmFeed = undefined;
		await change(
			async () => {
				shownLinks = (await actions.rotateFeed({})) as {
					url: string;
					webcalUrl: string;
				};
			},
			feed.active ? m.feed_rotated() : m.feed_created(),
		);
	}

	/** Turns the feed off: its link stops working at once. */
	async function turnFeedOff(): Promise<void> {
		confirmFeed = undefined;
		shownLinks = undefined;
		await change(() => actions.turnOffFeed({}), m.feed_turned_off());
	}
</script>

<Heading level={2}>{m.accounts_heading()}</Heading>

{#if failed}
	<Alert kind="danger">{m.load_failed()}</Alert>
{:else if loaded}
	{#if failure !== ""}
		<Alert kind="danger">{failure}</Alert>
	{/if}
	<p role="status" aria-live="polite" class="text-sm">{notice}</p>

	{#if accounts.length === 0}
		<P>{m.accounts_none()}</P>
	{:else}
		<ul class="flex flex-col gap-4">
			{#each accounts as account (account.id)}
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
							<li class="flex flex-wrap items-center gap-3">
								<span>{calendar.displayName}</span>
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
								{:else if calendar.push}
									<Button
										type="button"
										onclick={() => setFlags(calendar, { isDefault: true })}
									>
										{m.calendar_make_default()}
									</Button>
								{/if}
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
			void save();
		}}
		novalidate
	>
		<Heading level={3}>
			{editing === "" ? m.account_add() : m.account_edit({ label })}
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
		<div class="flex flex-wrap gap-2">
			<Button type="button" onclick={() => void test()}>
				{m.account_test()}
			</Button>
			<Button type="submit" color="primary">{m.account_save()}</Button>
		</div>
	</form>

	{#if kinds.length > 0}
		<Heading level={2}>{m.kinds_heading()}</Heading>
		<ul class="flex flex-col gap-4">
			{#each kinds as kind (kind.key)}
				<li class="flex flex-col gap-2">
					<Checkbox bind:checked={kind.enabled}>
						{m.kind_enabled({ kind: kind.label })}
					</Checkbox>
					<Field label={m.kind_target({ kind: kind.label })}>
						<Select bind:value={kind.calendarId}>
							<option value="">{m.kind_target_default()}</option>
							{#each writable as calendar (calendar.id)}
								<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the data is typed and loaded once, so the null path never runs -->
								<option value={calendar.id}>{calendar.displayName}</option>
								<!-- v8 ignore stop -->
							{/each}
						</Select>
					</Field>
					<div>
						<Button type="button" onclick={() => void saveKind(kind)}>
							{m.kind_save()}
						</Button>
					</div>
				</li>
			{/each}
		</ul>
	{:else}
		<Heading level={2}>{m.kinds_heading()}</Heading>
		<P>{m.kinds_none()}</P>
	{/if}

	<Heading level={2}>{m.feed_heading()}</Heading>
	<P>{m.feed_intro()}</P>
	<P>{feed.active ? m.feed_active() : m.feed_none()}</P>
	<div class="flex flex-wrap gap-2">
		{#if feed.active}
			<Button type="button" onclick={() => (confirmFeed = "rotate")}>
				{m.feed_rotate()}
			</Button>
			<Button
				type="button"
				color="danger"
				onclick={() => (confirmFeed = "off")}
			>
				{m.feed_turn_off()}
			</Button>
		{:else}
			<Button type="button" color="primary" onclick={() => void newFeedLink()}>
				{m.feed_create()}
			</Button>
		{/if}
	</div>
	{#if shownLinks !== undefined}
		{const links = $derived(shownLinks)}
		<Field label={m.feed_webcal_label()} hint={m.feed_shown_once()}>
			<Input readonly value={links.webcalUrl} />
		</Field>
		<Field label={m.feed_https_label()}>
			<Input readonly value={links.url} />
		</Field>
	{/if}

	{#if confirmFeed !== undefined}
		{const kind = $derived(confirmFeed)}
		<ConfirmDialog
			title={kind === "rotate"
				? m.feed_rotate_title()
				: m.feed_turn_off_title()}
			confirmLabel={kind === "rotate"
				? m.feed_rotate_confirm()
				: m.feed_turn_off_confirm()}
			danger
			onconfirm={() => void (kind === "rotate" ? newFeedLink() : turnFeedOff())}
			onabort={() => (confirmFeed = undefined)}
		>
			<P>{kind === "rotate" ? m.feed_rotate_body() : m.feed_turn_off_body()}</P>
		</ConfirmDialog>
	{/if}

	{#if confirmRemove !== undefined}
		{const target = $derived(confirmRemove)}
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
