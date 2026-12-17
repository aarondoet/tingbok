<!--
	The search index's admin panel: the entries per kind, when the index was last rebuilt, and the action that
	starts a rebuild. The rebuild runs as a job; the counts are read again when the panel is opened.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { messageByKey } from "@tingbok/plugin-sdk/i18n";
	import {
		Alert,
		Button,
		Heading,
		P,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";

	const actions = usePluginActions("builtin:search");
	type Overview = Awaited<ReturnType<typeof actions.overview>>;

	let overview = $state.raw<Overview | undefined>();
	let failed = $state(false);
	let started = $state(false);

	const load = async () => {
		try {
			overview = await actions.overview({});
			failed = false;
		} catch {
			failed = true;
		}
	};

	const rebuild = async () => {
		started = false;
		try {
			await actions.rebuild({});
			started = true;
		} catch {
			failed = true;
		}
	};

	onMount(load);

	/** A stored kind label is a message key; it reads as text where its message is loaded. */
	const textOf = (key: string): string => {
		const found = messageByKey(key);
		return found === undefined ? key : (found as unknown as () => string)();
	};
</script>

<Heading level={2}>{m.admin_heading()}</Heading>

{#if failed}
	<Alert kind="danger">{m.failed()}</Alert>
{:else if overview === undefined}
	<P role="status">{m.loading()}</P>
{:else}
	<P>
		{overview.rebuiltAt
			? m.admin_rebuilt_at({ when: overview.rebuiltAt })
			: m.admin_rebuilt_never()}
	</P>
	{#if overview.kinds.length === 0}
		<P>{m.admin_empty()}</P>
	{:else}
		<Table>
			<TableCaption>{m.admin_kinds_caption()}</TableCaption>
			<TableHead>
				<TableRow>
					<TableHeaderCell scope="col">{m.admin_column_kind()}</TableHeaderCell>
					<TableHeaderCell scope="col">
						{m.admin_column_entries()}
					</TableHeaderCell>
				</TableRow>
			</TableHead>
			<TableBody>
				{#each overview.kinds as kind (kind.id)}
					<TableRow>
						<TableCell>{textOf(kind.label)}</TableCell>
						<TableCell>{kind.entries}</TableCell>
					</TableRow>
				{/each}
			</TableBody>
		</Table>
	{/if}
	<Button type="button" onclick={rebuild}>{m.admin_rebuild()}</Button>
	{#if started}
		<Alert kind="success">{m.admin_rebuild_started()}</Alert>
	{/if}
{/if}
