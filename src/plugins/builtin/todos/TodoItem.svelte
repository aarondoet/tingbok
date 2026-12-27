<!--
	One todo as every list shows it: its number (a link to its page), status, the first line of its text and
	what else is set. `compact` leaves out the details that a narrow place has no room for.
-->
<script lang="ts">
	import { A, Badge } from "@tingbok/plugin-sdk/ui";
	import DraftChip from "./DraftChip.svelte";
	import { m } from "./i18n.gen.js";
	import { day, STATUS_COLOURS, statusLabel, todoHref } from "./labels.ts";
	import type { TodoDto } from "./server.ts";
	import TodoHistory from "./TodoHistory.svelte";

	const {
		todo,
		compact = false,
		linked = true,
		history = true,
	}: {
		todo: TodoDto;
		compact?: boolean;
		/** Whether the reader may open the todo's page. */
		linked?: boolean;
		/** Whether to offer the history, which needs JavaScript. */
		history?: boolean;
	} = $props();

	const title = $derived(todo.body.split("\n")[0]);
	const names = $derived(
		todo.assignees.map((assignee) => assignee.name).join(", "),
	);
</script>

<li class="rounded border border-border p-2 text-sm">
	<p class="flex flex-wrap items-center gap-1">
		{#if linked}
			<A standalone href={todoHref(todo.id)}>
				{todo.id}
			</A>
		{:else}
			<span>{todo.id}</span>
		{/if}
		<Badge color={STATUS_COLOURS[todo.status]}>
			{statusLabel(todo.status)}
		</Badge>
		{#if todo.draft}<DraftChip />{/if}
		<span class="font-medium">{title}</span>
	</p>
	<p class="flex flex-wrap gap-x-3">
		{#if todo.due}<span>{m.due({ date: day(todo.due) })}</span>{/if}
		{#if names}<span>{m.assigned_to({ names })}</span>{/if}
		{#if todo.mine?.direct}<Badge color="primary">{m.mine_direct()}</Badge>{/if}
		{#if todo.mine && todo.mine.groups.length > 0}
			<Badge>{m.mine_group({ names: todo.mine.groups.join(", ") })}</Badge>
		{/if}
		{#if !compact}
			{#if todo.waiting}<span>{m.waiting({ reason: todo.waiting })}</span>{/if}
			{#if todo.start}<span>{m.start({ date: day(todo.start) })}</span>{/if}
			{#if todo.since}<span>{m.since({ date: day(todo.since) })}</span>{/if}
			<span>{m.type({ name: todo.typeName })}</span>
			{#each todo.tags as tag (tag)}<span>{m.tag({ tag })}</span>{/each}
			<span>{m.protocols({ count: todo.protocols })}</span>
		{/if}
	</p>
	{#if history}<TodoHistory id={todo.id} />{/if}
</li>
