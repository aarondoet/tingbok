<!--
	One todo as every list shows it: its number (a link to its page), status, the first line of its text and
	what else is set. `compact` leaves out the details that a narrow place has no room for. Who may change the
	status does it here; the row stays where it is, also when it no longer matches the list's filter.
-->
<script lang="ts">
	import { Slot } from "@tingbok/plugin-sdk/client";
	import { A, Badge } from "@tingbok/plugin-sdk/ui";
	import DraftChip from "./DraftChip.svelte";
	import { m } from "./i18n.gen.js";
	import { day, STATUS_COLOURS, statusLabel, todoHref } from "./labels.ts";
	import type { TodoDto } from "./server.ts";
	import StatusMenu from "./StatusMenu.svelte";
	import TodoHistory from "./TodoHistory.svelte";

	const {
		todo: given,
		compact = false,
		linked = true,
		history = true,
	}: {
		todo: TodoDto;
		compact?: boolean;
		/** Whether the reader may open the todo's page. */
		linked?: boolean;
		/** Whether to offer what needs JavaScript: the status menu, the history and other plugins' actions. */
		history?: boolean;
	} = $props();

	/** The todo as the list has it, or as it is since it was changed here. */
	let todo = $derived(given);
	const changed = (now: TodoDto) => {
		todo = todo.mine ? { ...now, mine: todo.mine } : now;
	};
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
		{#if history}
			<StatusMenu {todo} onchanged={changed} />
		{:else}
			<Badge color={STATUS_COLOURS[todo.status]}>
				{statusLabel(todo.status)}
			</Badge>
		{/if}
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
	{#if history}
		<div class="flex flex-wrap items-center gap-1">
			<TodoHistory id={todo.id} />
			<Slot name="builtin:todos/todo.actions" props={{ todoId: todo.id }} />
		</div>
	{/if}
</li>
