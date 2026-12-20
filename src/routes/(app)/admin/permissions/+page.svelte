<!--
	The permissions overview (read-only): every registered permission with its rule, the
	permissions it implies and is implied by, and the files that check it; then the implications
	that grant nothing (unregistered sources) and the known groups with where each one is used.
-->
<script lang="ts">
	import {
		Alert,
		Code,
		Heading,
		Li,
		P,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
		Ul,
	} from "@tingbok/plugin-sdk/ui";
	import HelpLink from "#lib/docs/HelpLink.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();
	const overview = $derived(data.overview);
</script>

<div class="flex flex-col gap-2">
	<div class="flex flex-wrap items-center justify-between gap-x-3">
		<Heading level={1}>{m.permissions_overview_title()}</Heading>
		<HelpLink topic="permissions" subject={m.permissions_overview_title()} />
	</div>
	<P class="max-w-prose">{m.permissions_overview_intro()}</P>
	{#if overview.warnings.length > 0}
		<Alert kind="warning" title={m.permissions_overview_warnings_title()}>
			<Ul>
				{#each overview.warnings as warning, index (index)}
					<Li>{warning}</Li>
				{/each}
			</Ul>
		</Alert>
	{/if}
	<Table>
		<TableCaption class="sr-only">
			{m.permissions_overview_caption()}
		</TableCaption>
		<TableHead>
			<TableRow>
				<TableHeaderCell>
					{m.permissions_overview_column_permission()}
				</TableHeaderCell>
				<TableHeaderCell>
					{m.permissions_overview_column_scope()}
				</TableHeaderCell>
				<TableHeaderCell>
					{m.permissions_overview_column_rule()}
				</TableHeaderCell>
				<TableHeaderCell>
					{m.permissions_overview_column_implied_by()}
				</TableHeaderCell>
				<TableHeaderCell>
					{m.permissions_overview_column_implies()}
				</TableHeaderCell>
				<TableHeaderCell>
					{m.permissions_overview_column_uses()}
				</TableHeaderCell>
			</TableRow>
		</TableHead>
		<TableBody>
			{#each overview.permissions as permission (permission.id)}
				{#snippet relations(links: { direct: string[]; effective: string[] })}
					{#if links.direct.length === 0}
						{m.permissions_overview_none()}
					{:else}
						<div class="break-all">
							{m.permissions_overview_direct({ ids: links.direct.join(", ") })}
						</div>
						<div class="break-all text-muted">
							{m.permissions_overview_effective({
								ids: links.effective.join(", "),
							})}
						</div>
					{/if}
				{/snippet}
				<TableRow>
					<TableCell>
						<Code class="break-all">{permission.id}</Code>
						<div>{permission.label}</div>
						<div class="text-muted">
							{m.permissions_overview_owner({ owner: permission.owner })}
						</div>
					</TableCell>
					<TableCell>{permission.scope}</TableCell>
					<TableCell>{permission.rule}</TableCell>
					<TableCell>
						{@render relations(permission.impliedBy)}
					</TableCell>
					<TableCell>
						{@render relations(permission.implies)}
					</TableCell>
					<TableCell>
						{#if permission.uses.length === 0}
							<span class="text-muted">
								{m.permissions_overview_uses_none()}
							</span>
						{:else}
							<Ul>
								{#each permission.uses as use (use)}
									<Li><Code class="break-all">{use}</Code></Li>
								{/each}
							</Ul>
						{/if}
					</TableCell>
				</TableRow>
			{/each}
		</TableBody>
	</Table>

	<Heading level={2}>{m.permissions_overview_groups_title()}</Heading>
	<P class="max-w-prose">{m.permissions_overview_groups_intro()}</P>
	{#if overview.groups.length === 0}
		<P>{m.permissions_overview_groups_none()}</P>
	{:else}
		<Table>
			<TableCaption class="sr-only">
				{m.permissions_overview_groups_caption()}
			</TableCaption>
			<TableHead>
				<TableRow>
					<TableHeaderCell>
						{m.permissions_overview_column_group()}
					</TableHeaderCell>
					<TableHeaderCell>
						{m.permissions_overview_column_last_seen()}
					</TableHeaderCell>
					<TableHeaderCell>
						{m.permissions_overview_column_used_for()}
					</TableHeaderCell>
				</TableRow>
			</TableHead>
			<TableBody>
				{#each overview.groups as group (group.name)}
					<TableRow>
						<TableCell><Code class="break-all">{group.name}</Code></TableCell>
						<TableCell>
							{group.lastSeenAt
								? m.permissions_overview_last_seen({ at: group.lastSeenAt })
								: m.permissions_overview_last_seen_never()}
						</TableCell>
						<TableCell>
							{#if group.uses.length === 0}
								<span class="text-muted">
									{m.permissions_overview_group_none()}
								</span>
							{:else}
								<Ul>
									{#each group.uses as use (use)}
										<Li>{use}</Li>
									{/each}
								</Ul>
							{/if}
						</TableCell>
					</TableRow>
				{/each}
			</TableBody>
		</Table>
	{/if}
</div>
