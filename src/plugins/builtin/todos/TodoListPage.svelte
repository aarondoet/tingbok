<!--
	"My todos" and "All todos": the filtered list, soonest due date first. "All todos" also counts the open
	todos per meeting type. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		A,
		Alert,
		Button,
		DatePicker,
		Field,
		Heading,
		Input,
		NoScriptNotice,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import { onMount } from "svelte";
	import { STATUSES, type TodoStatus, UNRESOLVED } from "./block.ts";
	import { m } from "./i18n.gen.js";
	import { statusLabel } from "./labels.ts";
	import type { TodoDto } from "./server.ts";
	import TodoList from "./TodoList.svelte";

	const { scope }: { scope: "all" | "mine" } = $props();

	const actions = usePluginActions("builtin:todos");
	type Answer = Awaited<ReturnType<typeof actions.list>>;

	let answer = $state.raw<Answer | undefined>();
	let failed = $state(false);
	let filter = $state({
		status: "unresolved",
		assignee: "",
		tag: "",
		dueFrom: undefined as Temporal.PlainDate | undefined,
		dueTo: undefined as Temporal.PlainDate | undefined,
		typeId: "",
		reach: "",
	});

	const title = $derived(
		scope === "mine" ? m.page_mine_title() : m.page_all_title(),
	);

	const statuses = (): TodoStatus[] | undefined => {
		if (filter.status === "") return undefined;
		return filter.status === "unresolved"
			? [...UNRESOLVED]
			: [filter.status as TodoStatus];
	};

	let generation = 0;
	async function load() {
		const mine = ++generation;
		failed = false;
		try {
			const status = statuses();
			const found = await actions.list({
				scope,
				...(status ? { status } : {}),
				...(filter.assignee ? { assignee: filter.assignee } : {}),
				...(filter.tag ? { tag: filter.tag } : {}),
				...(filter.dueFrom ? { dueFrom: filter.dueFrom.toString() } : {}),
				...(filter.dueTo ? { dueTo: filter.dueTo.toString() } : {}),
				...(filter.typeId ? { typeId: filter.typeId } : {}),
			});
			if (mine === generation) answer = found;
		} catch {
			if (mine === generation) failed = true;
		}
	}
	onMount(load);

	function apply(event: SubmitEvent) {
		event.preventDefault();
		void load();
	}

	function showType(id: string) {
		filter.typeId = id;
		void load();
	}

	/** Direct and group assignments are told apart on "My todos", in the browser. */
	const shown = $derived.by((): readonly TodoDto[] => {
		// Read only by the list, which is there once the answer is.
		const todos = answer!.todos;
		if (scope !== "mine" || filter.reach === "") return todos;
		return todos.filter((todo) =>
			filter.reach === "direct"
				? todo.mine?.direct
				: (todo.mine?.groups.length ?? 0) > 0,
		);
	});
</script>

<div class="space-y-4">
	<Heading level={1}>{title}</Heading>
	<nav aria-label={m.pages_label()} class="flex gap-3">
		<A
			standalone
			href="/x/builtin/todos"
			aria-current={scope === "mine" ? "page" : undefined}
		>
			{m.page_mine_title()}
		</A>
		<A
			standalone
			href="/x/builtin/todos/all"
			aria-current={scope === "all" ? "page" : undefined}
		>
			{m.page_all_title()}
		</A>
	</nav>
	<NoScriptNotice />

	<form
		role="search"
		aria-label={m.filter_label()}
		class="flex flex-wrap items-end gap-3"
		onsubmit={apply}
	>
		<Field label={m.filter_status()}>
			<Select bind:value={filter.status}>
				<option value="unresolved">{m.filter_unresolved()}</option>
				<option value="">{m.filter_any()}</option>
				<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the data is typed and loaded once, so the null path never runs -->
				{#each STATUSES as status (status)}
					<option value={status}>{statusLabel(status)}</option>
				{/each}
				<!-- v8 ignore stop -->
			</Select>
		</Field>
		{#if answer?.people}
			{#if scope === "all"}
				<Field label={m.filter_assignee()}>
					<Input bind:value={filter.assignee} />
				</Field>
			{:else}
				<Field label={m.filter_reach()}>
					<Select bind:value={filter.reach}>
						<option value="">{m.filter_reach_all()}</option>
						<option value="direct">{m.filter_reach_direct()}</option>
						<option value="group">{m.filter_reach_group()}</option>
					</Select>
				</Field>
			{/if}
		{/if}
		<Field label={m.filter_tag()}>
			<Input bind:value={filter.tag} />
		</Field>
		<Field label={m.filter_from()}>
			<DatePicker bind:value={filter.dueFrom} />
		</Field>
		<Field label={m.filter_to()}>
			<DatePicker bind:value={filter.dueTo} />
		</Field>
		<Field label={m.filter_type()}>
			<Select bind:value={filter.typeId}>
				<option value="">{m.filter_all_types()}</option>
				<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the data is typed and loaded once, so the null path never runs -->
				{#each answer?.types ?? [] as type (type.id)}
					<option value={type.id}>{type.name}</option>
				{/each}
				<!-- v8 ignore stop -->
			</Select>
		</Field>
		<Button type="submit">{m.filter_apply()}</Button>
	</form>

	{#if failed}
		<Alert kind="danger">{m.failed()}</Alert>
	{:else if answer === undefined}
		<P role="status">{m.loading()}</P>
	{:else}
		{#if scope === "mine" && !answer.people}
			<Alert kind="info">
				<span>{m.no_people()}</span>
				<A standalone href="/x/builtin/todos/all">{m.back_to_list()}</A>
			</Alert>
		{:else}
			{#if scope === "all" && answer.types.length > 0}
				<section aria-labelledby="todo-counts">
					<Heading level={2} id="todo-counts">{m.counts_label()}</Heading>
					<ul class="flex flex-wrap gap-2">
						{#each answer.types as type (type.id)}
							<li>
								<Button
									color="secondary"
									aria-pressed={filter.typeId === type.id}
									onclick={() =>
										showType(filter.typeId === type.id ? "" : type.id)}
								>
									{m.count_type({ name: type.name, count: type.open })}
								</Button>
							</li>
						{/each}
					</ul>
				</section>
			{/if}
			<TodoList todos={shown} empty={m.list_empty()} label={title} />
		{/if}
	{/if}
</div>
