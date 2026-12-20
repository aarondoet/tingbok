<!--
	A new protocol: its meeting type, its date and whether the meeting starts now. The form is a remote
	form; the page says that creating needs JavaScript, and the protocol list works without it.
-->
<script lang="ts">
	import {
		Button,
		Field,
		Heading,
		Input,
		NoScriptNotice,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import { create } from "#lib/remote/protocols.remote.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	const { fields } = create;
	const messages = (issues: { message: string }[] | undefined) =>
		issues?.map((issue) => issue.message);

	/** An option's text: the type's name and its short name. */
	const typeLabel = (type: { name: string; shortName: string }) =>
		`${type.name} (${type.shortName})`;
</script>

<Heading level={1}>{m.protocols_new_title()}</Heading>
<NoScriptNotice />
<P class="max-w-prose">{m.protocols_new_intro()}</P>

{#if data.types.length === 0}
	<P>{m.protocols_new_no_types()}</P>
{:else}
	<form {...create} class="grid max-w-md gap-2" novalidate>
		<Field
			label={m.protocols_new_type()}
			error={messages(fields.typeId.issues())}
			required
		>
			<Select {...fields.typeId.as("select")} required>
				{#each data.types as type (type.id)}
					<option value={type.id}>{typeLabel(type)}</option>
				{/each}
			</Select>
		</Field>
		<Field
			label={m.protocols_new_date()}
			hint={m.protocols_new_date_hint()}
			error={messages(fields.date.issues())}
			required
		>
			<Input
				{...fields.date.as("text")}
				placeholder={m.protocols_new_date_hint()}
			/>
		</Field>
		<label
			class="flex min-h-control items-center gap-2 text-sm pointer-coarse:min-h-touch"
		>
			<input {...fields.startNow.as("checkbox")} />
			<span>{m.protocols_new_start_now()}</span>
		</label>
		<div>
			<Button>{m.protocols_new_submit()}</Button>
		</div>
	</form>
{/if}
