<!--
	The meeting types the user may read. Those they may manage link to their settings; administrators
	also create types here. Works without JavaScript: links and a plain page.
-->
<script lang="ts">
	import {
		A,
		Badge,
		Code,
		Heading,
		P,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import { resolve } from "$app/paths";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();
</script>

<div class="flex flex-col gap-2">
	<Heading level={1}>{m.meeting_types_title()}</Heading>
	<P class="max-w-prose">{m.meeting_types_intro()}</P>

	{#if data.deleted}
		<P role="status">{m.meeting_types_deleted()}</P>
	{/if}

	{#if data.canCreate}
		<div>
			<A standalone href={resolve("/(app)/meeting-types/new")}>
				{m.meeting_types_create_link()}
			</A>
		</div>
	{/if}

	{#if data.types.length === 0}
		<P>{m.meeting_types_none()}</P>
	{:else}
		<Table>
			<TableCaption class="sr-only">{m.meeting_types_caption()}</TableCaption>
			<TableHead>
				<TableRow>
					<TableHeaderCell>{m.meeting_type_name()}</TableHeaderCell>
					<TableHeaderCell>{m.meeting_type_short_name()}</TableHeaderCell>
					<TableHeaderCell>{m.meeting_type_anonymous_read()}</TableHeaderCell>
					<TableHeaderCell>{m.meeting_types_column_actions()}</TableHeaderCell>
				</TableRow>
			</TableHead>
			<TableBody>
				{#each data.types as type (type.id)}
					<TableRow>
						<TableCell class="font-medium">{type.name}</TableCell>
						<TableCell><Code>{type.shortName}</Code></TableCell>
						<TableCell>
							<Badge color={type.anonymousRead ? "success" : "neutral"}>
								{type.anonymousRead
									? m.meeting_type_anonymous_read_yes()
									: m.meeting_type_anonymous_read_no()}
							</Badge>
						</TableCell>
						<TableCell>
							{#if type.canManage}
								<A
									standalone
									href={resolve("/(app)/meeting-types/[id]", { id: type.id })}
									aria-label={m.meeting_types_edit_label({ name: type.name })}
								>
									{m.meeting_types_edit()}
								</A>
							{/if}
						</TableCell>
					</TableRow>
				{/each}
			</TableBody>
		</Table>
	{/if}
</div>
