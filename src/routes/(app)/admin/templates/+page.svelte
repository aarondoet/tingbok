<!--
	The PDF templates: the list with the meeting types that use each, and a form that creates one (its
	first version is the default template). A plain form, so it also works without JavaScript. Which
	template a meeting type uses is chosen in the type's settings.
-->
<script lang="ts">
	import {
		A,
		Alert,
		Button,
		Field,
		Heading,
		Input,
		P,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
	} from "@tingbok/plugin-sdk/ui";
	import HelpLink from "#lib/docs/HelpLink.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import { resolve } from "$app/paths";
	import { create } from "#lib/remote/templates.remote.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	const { fields } = create;
	const messages = (issues: { message: string }[] | undefined) =>
		issues?.map((issue) => issue.message);
</script>

<div class="flex flex-wrap items-center justify-between gap-x-3">
	<Heading level={1}>{m.admin_templates_title()}</Heading>
	<HelpLink topic="templates" subject={m.admin_templates_title()} />
</div>
<P class="max-w-prose">{m.admin_templates_intro()}</P>
{#if data.deleted}
	<Alert role="status">{m.admin_templates_deleted()}</Alert>
{/if}

{#if data.templates.length === 0}
	<P>{m.admin_templates_empty()}</P>
{:else}
	<Table>
		<TableCaption>{m.admin_templates_list()}</TableCaption>
		<TableHead>
			<TableRow>
				<TableHeaderCell>{m.admin_templates_name()}</TableHeaderCell>
				<TableHeaderCell>{m.admin_templates_version()}</TableHeaderCell>
				<TableHeaderCell>{m.admin_templates_used_by()}</TableHeaderCell>
			</TableRow>
		</TableHead>
		<TableBody>
			{#each data.templates as template (template.id)}
				<TableRow>
					<TableHeaderCell scope="row">
						<A
							standalone
							href={resolve("/(app)/admin/templates/[id]", { id: template.id })}
						>
							{template.name}
						</A>
					</TableHeaderCell>
					<TableCell>{template.version}</TableCell>
					<TableCell>
						{template.usedBy.length > 0
							? template.usedBy.join(", ")
							: m.admin_templates_unused()}
					</TableCell>
				</TableRow>
			{/each}
		</TableBody>
	</Table>
{/if}

<form {...create} class="grid max-w-md gap-2" novalidate>
	<Heading level={2}>{m.admin_templates_create()}</Heading>
	<Field
		label={m.admin_templates_name()}
		hint={m.admin_templates_create_hint()}
		error={messages(fields.name.issues())}
		required
	>
		<Input {...fields.name.as("text")} />
	</Field>
	<div>
		<Button>{m.admin_templates_create_button()}</Button>
	</div>
</form>
