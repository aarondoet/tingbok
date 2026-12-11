<!--
	The attachment limits: the largest file and the media types that may be attached. A plain form, so it
	also works without JavaScript. The limits apply to uploads from the next request on, on every instance.
-->
<script lang="ts">
	import {
		Alert,
		Button,
		Field,
		Heading,
		Input,
		P,
		Textarea,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import { saveLimits } from "#lib/remote/attachments.remote.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	const { fields } = saveLimits;
	const messages = (issues: { message: string }[] | undefined) =>
		issues?.map((issue) => issue.message);
</script>

<Heading level={1}>{m.admin_attachments_title()}</Heading>
<P class="max-w-prose">{m.admin_attachments_intro()}</P>
{#if data.saved}
	<Alert role="status">{m.admin_attachments_saved()}</Alert>
{/if}
<form {...saveLimits} class="grid max-w-md gap-2" novalidate>
	<Field
		label={m.admin_attachments_size()}
		hint={m.admin_attachments_size_hint()}
		error={messages(fields.maxMegabytes.issues())}
		required
	>
		<Input
			{...fields.maxMegabytes.as("text")}
			value={String(data.maxMegabytes)}
			inputmode="numeric"
		/>
	</Field>
	<Field
		label={m.admin_attachments_types()}
		hint={m.admin_attachments_types_hint()}
		error={messages(fields.mimeTypes.issues())}
		required
	>
		<Textarea
			{...fields.mimeTypes.as("text")}
			value={data.mimeTypes}
			rows={12}
		/>
	</Field>
	<div>
		<Button>{m.admin_attachments_save()}</Button>
	</div>
</form>
