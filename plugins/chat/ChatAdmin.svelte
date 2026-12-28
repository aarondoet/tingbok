<!--
	The administration of the chat: the channels, a test message to each, and what became of the newest messages.
	Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		Alert,
		Button,
		ConfirmDialog,
		Heading,
		NoScriptNotice,
		P,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount, tick } from "svelte";
	import ChannelForm from "./ChannelForm.svelte";
	import { m } from "./i18n.gen.js";
	import {
		errorText,
		kindText,
		languageName,
		occasionText,
		stateText,
	} from "./labels.ts";

	const actions = usePluginActions("tingbok:chat");
	type Stored = Awaited<ReturnType<typeof actions.channels>>;
	type Channel = Stored["channels"][number];

	let stored = $state.raw<Stored>();
	let messages = $state.raw<Awaited<ReturnType<typeof actions.messages>>>([]);
	let phase = $state<"loading" | "failed" | "ready">();
	/** The open form, for a new channel or a stored one. */
	let form = $state.raw<{ channel?: Channel }>();
	let removing = $state.raw<Channel>();
	let notice = $state("");
	let failed = $state(false);
	let page = $state<HTMLElement>();

	/** Keeps the keyboard where the work goes on when the focused control disappears. */
	const focus = async (selector: string) => {
		await tick();
		page!.querySelector<HTMLElement>(selector)!.focus();
	};

	async function load() {
		[stored, messages] = await Promise.all([
			actions.channels({}),
			actions.messages({}),
		]);
	}

	onMount(async () => {
		phase = "loading";
		phase = await load().then(
			() => "ready" as const,
			() => "failed" as const,
		);
	});

	/** Does something and shows how it is afterwards; `done` is what to say about it. */
	async function run(work: () => Promise<boolean>, done = "") {
		notice = "";
		failed = false;
		try {
			const succeeded = await work();
			await load();
			if (succeeded) notice = done;
			failed = !succeeded;
		} catch {
			failed = true;
		}
	}

	function open(channel?: Channel) {
		notice = "";
		form = channel === undefined ? {} : { channel };
		return focus("form input");
	}
	function close() {
		form = undefined;
		return focus("[data-add-channel]");
	}
	async function saved() {
		await run(async () => true, m.channel_saved());
		await close();
	}
	async function remove(channel: Channel) {
		removing = undefined;
		await run(
			async () => (await actions.removeChannel({ id: channel.id })).removed,
			m.channel_removed(),
		);
		// A form for another channel stays open with what was typed.
		if (form?.channel?.id === channel.id) form = undefined;
		await focus(form === undefined ? "[data-add-channel]" : "form input");
	}
	const test = ({ id }: Channel) =>
		run(
			async () => (await actions.testChannel({ id })).queued,
			m.channel_tested(),
		);
	async function again(id: string) {
		await run(
			async () => (await actions.sendAgain({ id })).queued,
			m.log_again_done(),
		);
		await focus("[data-refresh]");
	}
</script>

<NoScriptNotice />

{#if phase === "loading"}
	<P role="status">{m.channels_loading()}</P>
{:else if phase === "failed"}
	<Alert kind="danger"><p role="alert">{m.channels_failed()}</p></Alert>
{:else if stored !== undefined}
	<section class="space-y-4" aria-labelledby="chat-channels" bind:this={page}>
		<div class="space-y-2">
			<Heading level={2} id="chat-channels">{m.channels_title()}</Heading>
			<P>{m.channels_intro()}</P>
			<div aria-live="polite">
				{#if notice !== ""}<P>{notice}</P>{/if}
			</div>
			{#if failed}
				<Alert kind="danger"><p role="alert">{m.action_failed()}</p></Alert>
			{/if}
			{#if stored.channels.length === 0}
				<P>{m.channels_empty()}</P>
			{:else}
				<Table>
					<TableCaption class="sr-only">{m.channels_title()}</TableCaption>
					<TableHead>
						<TableRow>
							<TableHeaderCell scope="col">{m.column_name()}</TableHeaderCell>
							<TableHeaderCell scope="col">{m.column_kind()}</TableHeaderCell>
							<TableHeaderCell scope="col">
								{m.column_language()}
							</TableHeaderCell>
							<TableHeaderCell scope="col">
								{m.column_actions()}
							</TableHeaderCell>
						</TableRow>
					</TableHead>
					<TableBody>
						{#each stored.channels as channel (channel.id)}
							{const name = $derived({ name: channel.name })}
							<TableRow>
								<TableHeaderCell scope="row">{channel.name}</TableHeaderCell>
								<TableCell>{kindText(channel.kind)}</TableCell>
								<TableCell>
									<span lang={channel.locale}>
										{languageName(channel.locale)}
									</span>
								</TableCell>
								<TableCell>
									<div class="flex flex-wrap gap-1">
										<Button
											color="secondary"
											aria-label={m.channel_edit(name)}
											onclick={() => open(channel)}
										>
											{m.edit()}
										</Button>
										<Button
											color="secondary"
											aria-label={m.channel_test(name)}
											onclick={() => test(channel)}
										>
											{m.test()}
										</Button>
										<Button
											color="secondary"
											aria-label={m.channel_remove(name)}
											onclick={() => (removing = channel)}
										>
											{m.remove()}
										</Button>
									</div>
								</TableCell>
							</TableRow>
						{/each}
					</TableBody>
				</Table>
			{/if}
			{#if form === undefined}
				<Button data-add-channel onclick={() => open()}>
					{m.channel_add()}
				</Button>
			{:else}
				{#key form}
					<ChannelForm
						channel={form.channel}
						languages={stored.languages}
						oncancel={close}
						onsaved={saved}
					/>
				{/key}
			{/if}
		</div>

		<div class="space-y-2">
			<Heading level={3}>{m.log_title()}</Heading>
			<Button
				color="secondary"
				data-refresh
				onclick={() => run(async () => true)}
			>
				{m.log_refresh()}
			</Button>
			{#if messages.length === 0}
				<P>{m.log_empty()}</P>
			{:else}
				<Table>
					<TableCaption class="sr-only">{m.log_title()}</TableCaption>
					<TableHead>
						<TableRow>
							<TableHeaderCell scope="col">{m.log_created()}</TableHeaderCell>
							<TableHeaderCell scope="col">{m.log_channel()}</TableHeaderCell>
							<TableHeaderCell scope="col">{m.log_occasion()}</TableHeaderCell>
							<TableHeaderCell scope="col">{m.log_state()}</TableHeaderCell>
							<TableHeaderCell scope="col">{m.log_attempts()}</TableHeaderCell>
							<TableHeaderCell scope="col">{m.log_actions()}</TableHeaderCell>
						</TableRow>
					</TableHead>
					<TableBody>
						{#each messages as message (message.id)}
							<TableRow>
								<TableCell>
									{m.log_at({ at: Temporal.Instant.from(message.createdAt) })}
								</TableCell>
								<TableCell>{message.channel}</TableCell>
								<TableCell>{occasionText(message.occasion)}</TableCell>
								<TableCell>
									<span>{stateText(message.state)}</span>
									{#if message.lastError !== null}
										<span class="block text-xs text-muted">
											{errorText(message.lastError)}
										</span>
									{/if}
								</TableCell>
								<TableCell>{message.attempts}</TableCell>
								<TableCell>
									{#if message.state === "failed"}
										<Button
											color="secondary"
											aria-label={m.log_again_label({
												channel: message.channel,
											})}
											onclick={() => again(message.id)}
										>
											{m.log_again()}
										</Button>
									{/if}
								</TableCell>
							</TableRow>
						{/each}
					</TableBody>
				</Table>
			{/if}
		</div>
	</section>
{/if}

{#if removing !== undefined}
	{const target = $derived(removing)}
	<ConfirmDialog
		title={m.remove_title({ name: target.name })}
		confirmLabel={m.remove_confirm()}
		danger
		onconfirm={() => remove(target)}
		onabort={() => (removing = undefined)}
	>
		<P>{m.remove_text()}</P>
	</ConfirmDialog>
{/if}
