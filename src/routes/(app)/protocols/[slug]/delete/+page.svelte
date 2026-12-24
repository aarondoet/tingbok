<!--
	The confirmation page of deleting a protocol: what the button of the protocol's page opens without
	JavaScript. The button here deletes at once, because the page itself is the confirmation.
-->
<script lang="ts">
	import { A, Alert, Button, Form, Heading, P } from "@tingbok/plugin-sdk/ui";
	import { resolve } from "$app/paths";
	import { m } from "#lib/i18n/generated/messages.js";
	import { remove } from "#lib/remote/protocols.remote.ts";
	import { DeleteProtocol } from "#lib/remote/protocols.schema.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();
</script>

<div class="flex flex-col gap-2">
	<Heading level={1}>{data.title()}</Heading>
	{#if data.publishing}
		<P>{m.protocol_delete_publishing()}</P>
	{:else}
		<P class="max-w-prose">{m.protocol_delete_consequence()}</P>
		<Form form={remove.preflight(DeleteProtocol)}>
			{#each remove.fields.allIssues() as issue, index (index)}
				<Alert kind="danger" role="alert">{issue.message}</Alert>
			{/each}
			<input {...remove.fields.protocolId.as("hidden", data.id)} />
			<input {...remove.fields.version.as("hidden", String(data.version))} />
			<input {...remove.fields.confirmed.as("hidden", "yes")} />
			<Button type="submit" color="danger">{m.protocol_action_delete()}</Button>
		</Form>
	{/if}
	<P>
		<A
			standalone
			href={resolve("/(app)/protocols/[slug]", { slug: data.slug })}
		>
			{m.protocol_delete_back()}
		</A>
	</P>
</div>
