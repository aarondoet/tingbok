<!-- Who signed a protocol, which roles are missing, and what exactly is signed. -->
<script lang="ts">
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		A,
		Code,
		P,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
	} from "@tingbok/plugin-sdk/ui";
	import type { ProtocolView } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { levelNote, stateText } from "./labels.ts";
	import { ROOT_PATH, signedPath } from "./paths.ts";

	type Props = { view: ProtocolView; slug: string };
	const { view, slug }: Props = $props();
</script>

<P>{stateText(view.state)}</P>
<Table>
	<TableCaption class="sr-only">{m.heading_signatures()}</TableCaption>
	<TableHead>
		<TableRow>
			<TableHeaderCell scope="col">{m.column_role()}</TableHeaderCell>
			<TableHeaderCell scope="col">{m.column_signature()}</TableHeaderCell>
		</TableRow>
	</TableHead>
	<TableBody>
		{#each view.roles as { id, name, signature } (id)}
			<TableRow>
				<TableHeaderCell scope="row">{name}</TableHeaderCell>
				<TableCell>
					{#if signature === undefined}
						{m.missing()}
					{:else}
						{m.signed_by({
							name: signature.name ?? m.name_removed(),
							at: Temporal.PlainDateTime.from(signature.at),
						})}
					{/if}
				</TableCell>
			</TableRow>
		{/each}
	</TableBody>
</Table>
{#if view.state === "signed"}
	<P class="flex flex-wrap gap-2">
		<A standalone href={signedPath(slug, "public")}>{m.download_signed()}</A>
		{#if view.internalHash !== undefined}
			<A standalone href={signedPath(slug, "internal")}>
				{m.download_signed_internal()}
			</A>
		{/if}
	</P>
{/if}
<div class="text-sm">
	<P>{m.checksums()}</P>
	<dl class="break-all">
		<dt>{m.hash_public()}</dt>
		<dd><Code>{view.publicHash}</Code></dd>
		{#if view.internalHash !== undefined}
			<dt>{m.hash_internal()}</dt>
			<dd><Code>{view.internalHash}</Code></dd>
		{/if}
	</dl>
	<P class="text-muted">{levelNote(view.level)}</P>
	{#if view.level === "advanced"}
		<P class="text-muted">{m.root_note()}</P>
		<P><A standalone href={ROOT_PATH}>{m.root_link()}</A></P>
	{/if}
	<P class="text-muted">{m.zone({ zone: view.timeZone })}</P>
</div>
