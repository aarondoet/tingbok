<!--
	The user's calendar settings, in their settings: their calendar accounts, for each kind of event other plugins
	send whether the user receives it and into which calendar, and their feed. Needs JavaScript.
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
	import type { AccountView, ServiceView } from "./accounts.ts";
	import Accounts from "./Accounts.svelte";
	import { errorText } from "./errors.ts";
	import { m } from "./i18n.gen.js";

	const actions = usePluginActions("builtin:calendar");

	type KindRow = {
		key: string;
		label: string;
		enabled: boolean;
		calendarId?: string;
	};

	let accounts = $state<AccountView[]>([]);
	let services = $state<ServiceView[]>([]);
	let kinds = $state<KindRow[]>([]);
	let writable = $state<{ id: string; displayName: string }[]>([]);
	let loaded = $state(false);
	let failed = $state(false);
	let notice = $state("");
	let failure = $state("");

	// The calendar feed: whether a link exists, the new links while they are shown (once), and the confirmation.
	let feed = $state<{ active: boolean }>({ active: false });
	let shownLinks = $state<{ url: string; webcalUrl: string } | undefined>(
		undefined,
	);
	let confirmFeed = $state<"rotate" | "off" | undefined>(undefined);

	async function load(): Promise<void> {
		const [mine, known, choices, calendars, status] = await Promise.all([
			actions.accounts({}),
			actions.services({}),
			actions.sourceKinds({}),
			actions.calendars({}),
			actions.feedStatus({}),
		]);
		feed = status as { active: boolean };
		accounts = mine;
		services = known;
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

	/** Runs one change, then reloads the settings and says what was done; a failure is shown as the reason. */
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

	const saveKind = ({ key, enabled, calendarId }: KindRow) =>
		change(async () => {
			await actions.saveSourceKind({
				key,
				enabled,
				...(calendarId === undefined || calendarId === ""
					? {}
					: { calendarId }),
			});
			return m.kind_saved();
		});

	/** Creates the feed link, or rotates it: the new links are shown once, and the old one stops working. */
	async function newFeedLink(): Promise<void> {
		confirmFeed = undefined;
		const done = feed.active ? m.feed_rotated() : m.feed_created();
		await change(async () => {
			shownLinks = await actions.rotateFeed({});
			return done;
		});
	}

	/** Turns the feed off: its link stops working at once. */
	async function turnFeedOff(): Promise<void> {
		confirmFeed = undefined;
		shownLinks = undefined;
		await change(async () => {
			await actions.turnOffFeed({});
			return m.feed_turned_off();
		});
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

	<Accounts scope="user" {accounts} {services} {change} />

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
{/if}
