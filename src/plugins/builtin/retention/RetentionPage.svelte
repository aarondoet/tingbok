<!--
	The retention administration: the rules per kind of data, the data without rules, the marked and exempt
	records, the legal holds and the run log. Everything is behind `builtin:retention.manage`, which the server
	checks on every call. The page needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Heading, NoScriptNotice, P } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import ExemptData from "./ExemptData.svelte";
	import HoldPanel from "./HoldPanel.svelte";
	import { m } from "./i18n.gen.js";
	import MarkList from "./MarkList.svelte";
	import PolicyEditor from "./PolicyEditor.svelte";
	import RunLog from "./RunLog.svelte";
	import type { Overview } from "./view.ts";

	const actions = usePluginActions("builtin:retention");

	let overview = $state<Overview | undefined>();
	let failure = $state<"forbidden" | "failed" | undefined>();
	/** Counts the loads, so that the list of marks follows a change made elsewhere on the page. */
	let version = $state(0);

	async function load() {
		try {
			overview = await actions.overview({});
			failure = undefined;
			version += 1;
		} catch (caught) {
			failure =
				(caught as { status?: number }).status === 403 ? "forbidden" : "failed";
		}
	}
	onMount(load);

	const labels = $derived(
		new Map(overview?.datasets.map(({ key, label }) => [key, label])),
	);
	/** The name of a kind of data; its key while its plugin is off. */
	const labelOf = (key: string) => labels.get(key) ?? key;
</script>

<Heading level={1}>{m.page_title()}</Heading>
<NoScriptNotice />

{#if failure}
	<Alert kind="danger" role="alert">
		{failure === "forbidden" ? m.no_access() : m.loading_failed()}
	</Alert>
{/if}
{#if overview}
	<P class="max-w-prose">{m.page_intro()}</P>
	<P class="max-w-prose">{m.page_grace({ days: overview.graceDays })}</P>

	<Heading level={2}>{m.rules_title()}</Heading>
	{#each overview.datasets.filter((entry) => entry.effect) as dataset (dataset.key)}
		<PolicyEditor
			{actions}
			{dataset}
			types={overview.types}
			graceDays={overview.graceDays}
			onsaved={load}
		/>
	{/each}

	<ExemptData datasets={overview.datasets} />
	<MarkList {actions} {labelOf} {version} />
	<HoldPanel
		{actions}
		holds={overview.holds}
		types={overview.types}
		onchanged={load}
	/>
	<RunLog {actions} {labelOf} runs={overview.runs} />
{/if}
