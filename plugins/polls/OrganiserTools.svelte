<!-- What the organiser does with a poll: see who is missing, the link for everybody, end it, delete it. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		A,
		Alert,
		Button,
		ConfirmDialog,
		type ConfirmationSnippet,
		Heading,
		P,
		requestConfirmation,
	} from "@tingbok/plugin-sdk/ui";
	import type { PollView } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { failureText } from "./labels.ts";

	type Props = { view: PollView; reload: () => Promise<void> };
	const { view, reload }: Props = $props();

	const actions = usePluginActions("tingbok:polls");
	let problem = $state("");
	let busy = $state(false);

	const everybody = $derived(view.people!);
	const guests = $derived(everybody.filter(({ viaLink }) => viaLink));
	const missing = $derived(
		everybody.filter(({ answers }) => answers === undefined),
	);
	const unreachable = $derived(
		everybody.filter((person) => person.unreachable),
	);
	const isOpen = $derived(view.state === "open");
	const namesOf = (people: readonly { name: string }[]) =>
		people.map(({ name }) => name).join(", ");

	interface Question {
		title: string;
		text: string;
		confirmLabel: string;
		danger?: boolean;
	}
	/** Asks first when there is something to ask, then does it and shows how things are now. */
	async function run(
		work: () => Promise<{ done: boolean }>,
		question?: Question,
	) {
		if (question && !(await requestConfirmation(confirmIt, question))) return;
		problem = "";
		busy = true;
		try {
			if (!(await work()).done) problem = m.action_failed();
			await reload();
		} catch (error) {
			problem = failureText(error);
		} finally {
			busy = false;
		}
	}

	const makeLink = () => run(() => actions.link({ id: view.id, on: true }));
	const renewLink = () =>
		run(() => actions.link({ id: view.id, on: true }), {
			title: m.link_renew_title(),
			text: m.link_renew_text(),
			confirmLabel: m.link_renew(),
		});
	const dropLink = () =>
		run(() => actions.link({ id: view.id, on: false }), {
			title: m.link_drop_title(),
			text: m.link_renew_text(),
			confirmLabel: m.link_drop(),
		});
	const removePerson = ({ id, name }: { id: string; name: string }) =>
		run(() => actions.removePerson({ id: view.id, person: id }), {
			title: m.person_remove_title({ name }),
			text: m.person_remove_text(),
			confirmLabel: m.person_remove_confirm(),
			danger: true,
		});
	const end = () =>
		run(() => actions.end({ id: view.id }), {
			title: m.end_title(),
			text: view.kind === "dates" ? m.end_text_dates() : m.end_text_question(),
			confirmLabel: m.end(),
		});
	const remove = () =>
		run(() => actions.remove({ id: view.id }), {
			title: m.remove_title(),
			text: m.remove_text(),
			confirmLabel: m.remove(),
			danger: true,
		});
</script>

{#snippet confirmIt({
	confirm,
	abort,
	data: question,
}: Parameters<ConfirmationSnippet<Question>>[0])}
	<ConfirmDialog
		title={question.title}
		confirmLabel={question.confirmLabel}
		danger={question.danger ?? false}
		onconfirm={confirm}
		onabort={abort}
	>
		<P>{question.text}</P>
	</ConfirmDialog>
{/snippet}

<section class="space-y-3" aria-labelledby="polls-run">
	<Heading level={2} id="polls-run">{m.run()}</Heading>
	{#if missing.length > 0}
		<P>
			{view.anonymous
				? m.people_asked({ names: namesOf(missing) })
				: m.people_missing({ names: namesOf(missing) })}
		</P>
	{/if}
	{#if unreachable.length > 0}
		<Alert kind="warning">
			{m.people_unreachable({ names: namesOf(unreachable) })}
		</Alert>
	{/if}
	{#if guests.length > 0}
		<div class="flex flex-wrap gap-2">
			{#each guests as guest (guest.id)}
				<Button
					color="secondary"
					disabled={busy}
					onclick={() => removePerson(guest)}
				>
					{m.person_remove({ name: guest.name })}
				</Button>
			{/each}
		</div>
	{/if}
	{#if isOpen && !view.anonymous}
		<Heading level={3}>{m.link_heading()}</Heading>
		{#if view.link === undefined}
			<P>{m.link_none()}</P>
		{:else}
			<p class="text-sm break-all">
				<A standalone href={view.link}>{view.link}</A>
			</p>
		{/if}
		<P>{m.link_hint()}</P>
		{#if view.open}
			<P>{m.link_hint_open()}</P>
		{/if}
		<div class="flex flex-wrap gap-2">
			{#if view.link === undefined}
				<Button color="secondary" disabled={busy} onclick={makeLink}>
					{m.link_make()}
				</Button>
			{:else}
				<Button color="secondary" disabled={busy} onclick={renewLink}>
					{m.link_renew()}
				</Button>
				<Button color="secondary" disabled={busy} onclick={dropLink}>
					{m.link_drop()}
				</Button>
			{/if}
		</div>
	{/if}
	<div class="flex flex-wrap gap-2">
		{#if isOpen}
			<Button color="secondary" disabled={busy} onclick={end}>
				{m.end()}
			</Button>
		{/if}
		<Button color="secondary" disabled={busy} onclick={remove}>
			{m.remove()}
		</Button>
	</div>
	{#if problem !== ""}
		<Alert kind="danger"><p role="alert">{problem}</p></Alert>
	{/if}
</section>
