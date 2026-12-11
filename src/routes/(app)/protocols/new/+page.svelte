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
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import { create } from "#lib/remote/protocols.remote.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	const { fields } = create;
	const messages = (issues: { message: string }[] | undefined) =>
		issues?.map((issue) => issue.message);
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
			<select
				name="typeId"
				required
				class="rounded-sm border border-fg/30 bg-bg px-2 py-1"
			>
				{#each data.types as type (type.id)}
					<option value={type.id}>{type.name} ({type.shortName})</option>
				{/each}
			</select>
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
		<label class="flex items-center gap-2 text-sm">
			<input type="checkbox" name="startNow" value="on" />
			{m.protocols_new_start_now()}
		</label>
		<div>
			<Button>{m.protocols_new_submit()}</Button>
		</div>
	</form>
{/if}
