<!--
	Changes everything about a todo but its text, for those who may edit the protocols of its meeting type. The
	change is stored outside of the protocols. Only what was changed here is sent, so somebody else's change of
	another field stays. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Combobox,
		type ComboboxOption,
		DatePicker,
		Field,
		Input,
		Modal,
		P,
		toast,
	} from "@tingbok/plugin-sdk/ui";
	import type { Temporal } from "@tingbok/plugin-sdk/time";
	import { m } from "./i18n.gen.js";
	import { day, refusalText } from "./labels.ts";
	import type { TodoChange } from "./model.ts";
	import type { TodoDto } from "./server.ts";

	const {
		todo,
		people,
		onchanged,
	}: {
		todo: TodoDto;
		/** Whether assignees are on. */
		people: boolean;
		onchanged: () => void;
	} = $props();

	const actions = usePluginActions("builtin:todos");
	const directory = usePluginActions("builtin:people");
	const uid = $props.id();

	type Form = {
		assignees: ComboboxOption[];
		/** Separated by commas. */
		tags: string;
		start: Temporal.PlainDate | undefined;
		due: Temporal.PlainDate | undefined;
		since: Temporal.PlainDate | undefined;
		waiting: string;
	};
	const date = (text: string | undefined) => (text ? day(text) : undefined);
	const formOf = (from: TodoDto): Form => ({
		assignees: from.assignees.map(({ handle, name }) => ({
			value: handle,
			label: name,
		})),
		tags: from.tags.join(", "),
		start: date(from.start),
		due: date(from.due),
		since: date(from.since),
		waiting: from.waiting ?? "",
	});
	/** What the fields say, as a change of every one of them. */
	const changeOf = (form: Form) => ({
		assignees: form.assignees.map(({ value }) => value),
		tags: form.tags
			.split(",")
			.map((tag) => tag.trim())
			.filter(Boolean),
		start: form.start?.toString() ?? null,
		due: form.due?.toString() ?? null,
		since: form.since?.toString() ?? null,
		waiting: form.waiting.trim() || null,
	});

	let open = $state(false);
	let form = $state<Form>(formOf({ assignees: [], tags: [] } as never));
	/** What the fields said when the form was opened. */
	let before: ReturnType<typeof changeOf>;
	let busy = $state(false);
	let error = $state("");

	function edit() {
		form = formOf(todo);
		before = changeOf(form);
		error = "";
		open = true;
	}

	/** People and people groups; whoever has no handle cannot be written into a protocol, so they are left out. */
	async function search(query: string): Promise<ComboboxOption[]> {
		const found = await directory.pickPeople({ query, includeGroups: true });
		return [...found.people, ...found.groups].flatMap(
			({ handle, displayName }) =>
				handle ? [{ value: handle, label: displayName }] : [],
		);
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		const now = changeOf(form);
		const change = Object.fromEntries(
			Object.entries(now).filter(
				([field, value]) =>
					JSON.stringify(value) !==
					JSON.stringify(before[field as keyof typeof before]),
			),
		) as TodoChange;
		busy = true;
		error = "";
		try {
			if (Object.keys(change).length > 0) {
				await actions.change({ id: todo.id, change: change as never });
				toast(m.saved(), "success");
				onchanged();
			}
			open = false;
		} catch (thrown) {
			error = refusalText(thrown, m.change_failed());
		} finally {
			busy = false;
		}
	}
</script>

<Button color="secondary" onclick={edit}>{m.edit()}</Button>

<Modal bind:open title={m.edit_title({ id: todo.id })}>
	<form id={`${uid}-form`} class="space-y-3" onsubmit={save}>
		<P>{m.edit_hint()}</P>
		{#if error}<Alert kind="danger">{error}</Alert>{/if}
		{#if people}
			<Field label={m.field_assignees()}>
				<Combobox multiple {search} bind:selected={form.assignees} />
			</Field>
		{/if}
		<div class="flex flex-wrap gap-3">
			<Field label={m.field_start()}>
				<DatePicker bind:value={form.start} />
			</Field>
			<Field label={m.field_due()}>
				<DatePicker bind:value={form.due} />
			</Field>
			<Field label={m.field_since()}>
				<DatePicker bind:value={form.since} />
			</Field>
		</div>
		<Field label={m.field_waiting()}>
			<Input bind:value={form.waiting} maxlength={500} />
		</Field>
		<Field label={m.field_tags()} hint={m.field_tags_hint()}>
			<Input bind:value={form.tags} />
		</Field>
	</form>
	{#snippet footer()}
		<Button color="secondary" onclick={() => (open = false)}>
			{m.carry_cancel()}
		</Button>
		<Button type="submit" form={`${uid}-form`} disabled={busy}>
			{m.edit_save()}
		</Button>
	{/snippet}
</Modal>
