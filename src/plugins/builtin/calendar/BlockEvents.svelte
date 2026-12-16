<!--
	The "Upcoming" block in the editor's preview and in the protocol. A draft shows its events live from the shared
	calendars it names; "Capture now" writes the current list into the block's body, and "Add event" creates an
	event in a shared calendar, which shows at once. A saved or published protocol shows the list captured into its
	body instead. Needs JavaScript: the events come from a remote call.
-->
<script lang="ts">
	import { untrack } from "svelte";
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Button, Heading, P, Spinner } from "@tingbok/plugin-sdk/ui";
	import EventForm from "./EventForm.svelte";
	import EventList from "./EventList.svelte";
	import type { EventItem } from "./EventRow.svelte";
	import { errorText } from "./errors.ts";
	import { m } from "./i18n.gen.js";

	type Props = {
		lang: string;
		source: string;
		attributes: Readonly<Record<string, unknown>>;
		body: string;
		protocolId: string;
	};

	/** One occurrence and one shared calendar the block offers, as the action answers them. */
	type Occurrence = {
		id: string;
		title: string;
		start: string;
		end?: string;
		allDay: boolean;
		calendar: { name: string; scope: "user" | "shared" };
		flagged: boolean;
	};
	type Answer = {
		mode: "live" | "captured";
		events: Occurrence[];
		addable: { id: string; name: string }[];
	};

	let { protocolId, attributes, body }: Props = $props();

	const actions = usePluginActions("builtin:calendar");

	let loading = $state(true);
	let mode = $state<"live" | "captured">("live");
	let events = $state<EventItem[]>([]);
	let addable = $state<{ id: string; name: string }[]>([]);
	let adding = $state(false);
	let capturing = $state(false);
	let failure = $state("");
	let announcement = $state("");

	/** The captured list: the body's lines that are list items, without their marker. */
	const captured = $derived(
		body
			.split("\n")
			.filter((line) => line.startsWith("- "))
			.map((line) => line.slice(2)),
	);

	/**
	 * What the list depends on: the protocol and the block's settings. A change of either asks the server again.
	 */
	const query = $derived(JSON.stringify({ protocolId, attributes }));
	// The answer of the latest request is the one shown: an earlier answer that arrives late is dropped.
	let generation = 0;

	/** Loads the events. A failure is named in an alert; the block then shows nothing but the alert. */
	async function load(): Promise<void> {
		const mine = ++generation;
		failure = "";
		try {
			const answer = (await actions.blockEvents({
				protocolId,
				attributes,
			})) as Answer;
			if (mine !== generation) return;
			mode = answer.mode;
			events = answer.events.map((item) => ({
				id: item.id,
				title: item.title,
				start: item.start,
				...(item.end === undefined ? {} : { end: item.end }),
				allDay: item.allDay,
				calendar: item.calendar,
				flagged: item.flagged,
			}));
			addable = answer.addable;
		} catch (error) {
			if (mine !== generation) return;
			failure = errorText(error);
		} finally {
			loading = false;
		}
	}

	async function capture(): Promise<void> {
		capturing = true;
		failure = "";
		announcement = "";
		try {
			await actions.captureNow({ protocolId });
			announcement = m.block_capture_done();
		} catch (error) {
			failure = errorText(error);
		} finally {
			capturing = false;
		}
	}

	// Only the query (the protocol and the settings as text) starts a request: the props are read untracked, so a
	// parent that passes equal settings as a new object does not ask the server again.
	$effect(() => {
		void query;
		untrack(() => void load());
	});
</script>

<section aria-label={m.block_title()} class="flex flex-col gap-3">
	{#if loading}
		<Spinner label={m.block_loading()} />
	{:else if mode === "captured"}
		<P>{m.block_captured_note()}</P>
		{#if captured.length === 0}
			<P>{m.block_empty()}</P>
		{:else}
			<ul aria-label={m.block_list_label()} class="list-disc pl-5">
				{#each captured as line (line)}
					<li>{line}</li>
				{/each}
			</ul>
		{/if}
	{:else}
		<P>{m.block_live_note()}</P>
		{#if events.length === 0}
			<P>{m.block_empty()}</P>
		{:else}
			<EventList {events} />
		{/if}
		<div class="flex flex-wrap gap-2">
			<Button
				type="button"
				color="secondary"
				disabled={capturing}
				onclick={capture}
			>
				{m.block_capture()}
			</Button>
			{#if addable.length > 0}
				<Button
					type="button"
					color="secondary"
					aria-expanded={adding}
					onclick={() => (adding = !adding)}
				>
					{adding ? m.block_add_close() : m.block_add_open()}
				</Button>
			{/if}
		</div>
		{#if adding}
			<div class="flex flex-col gap-2 border-t border-control pt-3">
				<Heading level={3}>{m.block_add_heading()}</Heading>
				<EventForm shared oncreated={load} />
			</div>
		{/if}
	{/if}
	{#if failure !== ""}
		<Alert kind="danger">{failure}</Alert>
	{/if}
	<p role="status" aria-live="polite" class="text-sm">{announcement}</p>
</section>
