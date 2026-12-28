<!--
	Imports protocols: choose files, look at what they hold, import. The files are read in the browser and sent piece by
	piece, because the server takes no large requests. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Heading, NoScriptNotice, P } from "@tingbok/plugin-sdk/ui";
	import { ATTACHMENT_MAX, PROTOCOLS_MAX } from "./actions.ts";
	import { openFiles } from "./files.ts";
	import { m } from "./i18n.gen.js";
	import { peopleIn } from "./plan.ts";
	import Preview from "./Preview.svelte";
	import Results from "./Results.svelte";
	import { type Job, type Outcome, runImport } from "./run.ts";
	import { readSource, type Source } from "./source.ts";

	const actions = usePluginActions("tingbok:import");

	type Compared = Awaited<ReturnType<typeof actions.compare>>;
	let preview = $state.raw<({ source: Source } & Compared) | undefined>();
	let job = $state.raw<Job | undefined>();
	let outcomes = $state.raw<ReadonlyMap<string, Outcome>>(new Map());
	let reading = $state(false);
	let running = $state(false);
	let failure = $state<string | undefined>();

	async function choose(
		event: Event & { currentTarget: HTMLInputElement },
	): Promise<void> {
		const input = event.currentTarget;
		const files = [...input.files!];
		// The same files can be chosen again.
		input.value = "";
		if (files.length === 0) return;
		preview = undefined;
		failure = undefined;
		reading = true;
		try {
			const { folders, damaged } = await openFiles(files);
			const read = await readSource(folders);
			const source: Source = {
				...read,
				problems: [
					...damaged.map((path) => ({ path, reason: "damaged" as const })),
					...read.problems,
				],
			};
			if (source.protocols.length > PROTOCOLS_MAX) {
				failure = m.too_many({ max: PROTOCOLS_MAX });
				return;
			}
			const compared = await actions.compare({
				keys: source.protocols.map(({ key }) => key),
				handles: peopleIn(source.protocols, source.people).flatMap(
					({ handle }) => (handle === undefined ? [] : [handle]),
				),
			});
			preview = { source, ...compared };
		} catch {
			failure = m.read_failed();
		} finally {
			reading = false;
		}
	}

	async function run(next: Job): Promise<void> {
		job = next;
		failure = undefined;
		running = true;
		try {
			await runImport(
				next,
				{ actions, fetch: (...request) => fetch(...request) },
				(changed) => {
					outcomes = new Map([
						...outcomes,
						...changed.map((outcome) => [outcome.key, outcome] as const),
					]);
				},
			);
		} catch {
			failure = m.import_failed();
		} finally {
			running = false;
		}
	}

	const start = (decided: Pick<Job, "protocols" | "people" | "to">) =>
		run({
			...decided,
			keys: preview!.source.protocols.map(({ key }) => key),
			attachmentMax: ATTACHMENT_MAX,
		});
	const retry = () =>
		run({
			...job!,
			protocols: job!.protocols.filter(
				({ key }) => outcomes.get(key)?.state !== "done",
			),
		});
	function more() {
		preview = undefined;
		job = undefined;
		outcomes = new Map();
		failure = undefined;
	}
</script>

<svelte:window
	onbeforeunload={(event) => {
		if (running) event.preventDefault();
	}}
/>

<div class="space-y-4">
	<Heading level={1}>{m.heading()}</Heading>
	<NoScriptNotice />
	{#if job === undefined}
		<div class="max-w-xl space-y-2">
			<P>{m.intro()}</P>
			<P>{m.one_instance()}</P>
			<label class="grid gap-1 text-sm">
				<span class="font-medium">{m.files()}</span>
				<input
					type="file"
					multiple
					accept=".zip,.md,application/zip,text/markdown"
					class="min-h-control pointer-coarse:min-h-touch"
					disabled={reading}
					onchange={choose}
				/>
			</label>
			<label class="grid gap-1 text-sm">
				<span class="font-medium">{m.folder()}</span>
				<input
					type="file"
					webkitdirectory
					class="min-h-control pointer-coarse:min-h-touch"
					disabled={reading}
					onchange={choose}
				/>
			</label>
		</div>
		<div role="status">
			{#if reading}
				<P>{m.reading()}</P>
			{:else if preview}
				<P>
					{preview.source.protocols.length === 0
						? m.nothing()
						: m.found({ count: preview.source.protocols.length })}
				</P>
			{/if}
		</div>
	{/if}
	{#if failure}<Alert kind="danger" role="alert">{failure}</Alert>{/if}
	{#if job}
		<Results
			outcomes={[...outcomes.values()]}
			people={preview!.source.people}
			{running}
			onretry={retry}
			onmore={more}
		/>
	{:else if preview}
		<Preview {...preview} onstart={start} />
	{/if}
</div>
