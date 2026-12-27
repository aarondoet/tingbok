<!--
	The status of a todo: a menu for a reader who may change it here, else only the badge. A change is stored at
	once, outside of the protocols. Needs JavaScript to change anything.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Badge,
		Button,
		Dropdown,
		DropdownItem,
		Icon,
		toast,
	} from "@tingbok/plugin-sdk/ui";
	import { STATUSES, type TodoStatus } from "./block.ts";
	import { m } from "./i18n.gen.js";
	import { refusalText, STATUS_COLOURS, statusLabel } from "./labels.ts";
	import type { TodoDto } from "./server.ts";

	const {
		todo,
		onchanged,
	}: {
		todo: TodoDto;
		/** Gets the todo as it is after a change. */
		onchanged: (todo: TodoDto) => void;
	} = $props();

	const actions = usePluginActions("builtin:todos");
	const others = $derived(STATUSES.filter((status) => status !== todo.status));
	const label = $derived(
		m.status_change({ id: todo.id, status: statusLabel(todo.status) }),
	);

	async function set(status: TodoStatus) {
		const { id } = todo;
		try {
			const answer = await actions.change({ id, change: { status } });
			toast(m.status_saved({ id, status: statusLabel(status) }), "success");
			if (answer.todo) onchanged(answer.todo);
		} catch (thrown) {
			toast(refusalText(thrown, m.change_failed()), "error");
		}
	}
</script>

{#if todo.may?.status}
	<Dropdown {label}>
		{#snippet trigger(attributes)}
			<Button {...attributes} color="secondary" aria-label={label}>
				<Badge color={STATUS_COLOURS[todo.status]}>
					{statusLabel(todo.status)}
				</Badge>
				<Icon name="chevronDown" />
			</Button>
		{/snippet}
		{#each others as status (status)}
			<DropdownItem onclick={() => set(status)}>
				{statusLabel(status)}
			</DropdownItem>
		{/each}
	</Dropdown>
{:else}
	<Badge color={STATUS_COLOURS[todo.status]}>{statusLabel(todo.status)}</Badge>
{/if}
