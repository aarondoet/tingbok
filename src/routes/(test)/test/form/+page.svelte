<!--
	Test-only: the SDK's controls in a remote form with a Valibot schema. Each `Field` shows the
	issues of its form field, which the control is described by. Works as a plain form post without
	JavaScript.
-->
<script lang="ts">
	import {
		Button,
		Checkbox,
		Combobox,
		Field,
		Heading,
		Input,
		Radio,
		Select,
		Textarea,
		Toggle,
	} from "@tingbok/plugin-sdk/ui";
	import { exampleForm } from "./form.remote.ts";

	// Test-only demo labels, never shown to users.
	const text = {
		heading: "Example form",
		title: "Title",
		email: "Email",
		notes: "Notes",
		kind: "Meeting type",
		board: "Board",
		plenary: "Plenary",
		none: "–",
		status: "Status",
		open: "Open",
		done: "Done",
		person: "Person",
		notify: "Notify the chair",
		public: "Public",
		save: "Save",
		saved: "Saved:",
	};
	const people = [
		{ value: "ada", label: "Ada Lovelace" },
		{ value: "grace", label: "Grace Hopper" },
	];
	const { fields } = exampleForm;
	const messages = (issues: { message: string }[] | undefined) =>
		issues?.map((issue) => issue.message);
</script>

<svelte:head><title>{text.heading}</title></svelte:head>

<main class="max-w-sm p-2">
	<Heading level={1}>{text.heading}</Heading>
	<form {...exampleForm} class="grid gap-2" novalidate>
		<Field label={text.title} error={messages(fields.title.issues())} required>
			<Input {...fields.title.as("text")} />
		</Field>
		<Field label={text.email} error={messages(fields.email.issues())}>
			<Input {...fields.email.as("email")} />
		</Field>
		<Field label={text.notes}>
			<Textarea {...fields.notes.as("text")} />
		</Field>
		<Field label={text.kind} error={messages(fields.kind.issues())}>
			<Select {...fields.kind.as("select")}>
				<option value="">{text.none}</option>
				<option value="board">{text.board}</option>
				<option value="plenary">{text.plenary}</option>
			</Select>
		</Field>
		<Field label={text.status} group error={messages(fields.status.issues())}>
			<Radio {...fields.status.as("radio", "open")}>{text.open}</Radio>
			<Radio {...fields.status.as("radio", "done")}>{text.done}</Radio>
		</Field>
		<Field label={text.person} error={messages(fields.person.issues())}>
			<Combobox name={fields.person.as("hidden", "").name} options={people} />
		</Field>
		<Checkbox {...fields.notify.as("checkbox")}>{text.notify}</Checkbox>
		<Toggle {...fields.public.as("checkbox")}>{text.public}</Toggle>
		<Button>{text.save}</Button>
	</form>
	{#if exampleForm.result}
		<p role="status">
			{text.saved}
			<output data-testid="saved">
				{JSON.stringify(exampleForm.result.saved)}
			</output>
		</p>
	{/if}
</main>
