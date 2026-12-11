<!--
	A new meeting type: its name and short name. The settings (agenda, fields, recurrence, access
	lists) are set on its page after it is created. Works as a plain form post without JavaScript.
-->
<script lang="ts">
	import { Button, Field, Heading, Input, P } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import { create } from "#lib/remote/meeting-types.remote.ts";

	const { fields } = create;
	const messages = (issues: { message: string }[] | undefined) =>
		issues?.map((issue) => issue.message);
</script>

<Heading level={1}>{m.meeting_types_new_title()}</Heading>
<P class="max-w-prose">{m.meeting_types_new_intro()}</P>

<form {...create} class="grid max-w-md gap-2" novalidate>
	<Field
		label={m.meeting_type_name()}
		error={messages(fields.name.issues())}
		required
	>
		<Input {...fields.name.as("text")} />
	</Field>
	<Field
		label={m.meeting_type_short_name()}
		hint={m.meeting_type_short_name_hint()}
		error={messages(fields.shortName.issues())}
		required
	>
		<Input {...fields.shortName.as("text")} />
	</Field>
	<div>
		<Button>{m.meeting_types_create()}</Button>
	</div>
</form>
