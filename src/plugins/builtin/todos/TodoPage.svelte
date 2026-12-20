<!--
	A todo's page, `/x/builtin/todos/<id>`: what it says now and every protocol it appears in. Needs
	JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		A,
		Alert,
		Badge,
		Heading,
		NoScriptNotice,
		P,
	} from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import DraftChip from "./DraftChip.svelte";
	import { m } from "./i18n.gen.js";
	import { day, STATUS_COLOURS, statusLabel } from "./labels.ts";
	import PlaceList from "./PlaceList.svelte";

	const { params }: { params: Record<string, string> } = $props();

	const actions = usePluginActions("builtin:todos");
	type Answer = Awaited<ReturnType<typeof actions.get>>;

	let answer = $state.raw<Answer | undefined>();
	let failed = $state(false);

	// Another todo's page is the same component, so it loads again when the number changes. The call itself
	// is not part of what the effect depends on.
	let generation = 0;
	async function load(id: string) {
		const mine = ++generation;
		answer = undefined;
		failed = false;
		try {
			const found = await actions.get({ id });
			if (mine === generation) answer = found;
		} catch {
			if (mine === generation) failed = true;
		}
	}
	const id = $derived(params.id!);
	$effect(() => {
		const wanted = id;
		untrack(() => void load(wanted));
	});

	const todo = $derived(answer?.todo);
</script>

<div class="space-y-4">
	<Heading level={1}>{`${m.page_todo_title()} ${params.id}`}</Heading>
	<NoScriptNotice />
	<P><A standalone href="/x/builtin/todos/all">{m.back_to_list()}</A></P>

	{#if failed}
		<Alert kind="danger">{m.failed()}</Alert>
	{:else if answer === undefined}
		<P role="status">{m.loading()}</P>
	{:else if todo === undefined}
		<Alert kind="info">{m.detail_missing()}</Alert>
	{:else}
		<p class="flex flex-wrap items-center gap-2">
			<Badge color={STATUS_COLOURS[todo.status]}>
				{statusLabel(todo.status)}
			</Badge>
			{#if todo.draft}<DraftChip />{/if}
		</p>
		<p class="whitespace-pre-wrap">{todo.body}</p>
		<ul class="text-sm">
			{#if todo.assignees.length > 0}
				<li>
					{m.assigned_to({
						names: todo.assignees.map((found) => found.name).join(", "),
					})}
				</li>
			{/if}
			{#if todo.start}<li>{m.start({ date: day(todo.start) })}</li>{/if}
			{#if todo.due}<li>{m.due({ date: day(todo.due) })}</li>{/if}
			{#if todo.since}<li>{m.since({ date: day(todo.since) })}</li>{/if}
			{#if todo.waiting}<li>{m.waiting({ reason: todo.waiting })}</li>{/if}
			{#each todo.tags as tag (tag)}<li>{m.tag({ tag })}</li>{/each}
			<li>{m.type({ name: todo.typeName })}</li>
		</ul>
		<section aria-labelledby="todo-places" class="space-y-2">
			<Heading level={2} id="todo-places">{m.detail_places()}</Heading>
			<PlaceList places={answer.places} />
		</section>
	{/if}
</div>
