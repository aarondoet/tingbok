<!--
	Test-only: a remote form whose critical action asks with `ConfirmDialog` when JavaScript runs,
	and is sent straight away without it.
-->
<script lang="ts">
	import { Button, ConfirmDialog, Form, Heading } from "@tingbok/plugin-sdk/ui";
	import { deleteThing } from "./confirm.remote.ts";

	// Test-only demo texts, never shown to users.
	const text = {
		heading: "Confirmation",
		title: "Delete the protocol “Budget”?",
		consequence: "Its text and history are deleted.",
		verb: "Delete protocol",
		deleted: "Deleted:",
	};
</script>

<svelte:head><title>{text.heading}</title></svelte:head>

<main class="p-2">
	<Heading level={1}>{text.heading}</Heading>
	<Form form={deleteThing}>
		{#snippet confirmation({ confirm, abort })}
			<ConfirmDialog
				title={text.title}
				confirmLabel={text.verb}
				danger
				onconfirm={confirm}
				onabort={abort}
			>
				{text.consequence}
			</ConfirmDialog>
		{/snippet}
		<input {...deleteThing.fields.name.as("hidden", "Budget")} />
		<Button color="danger">{text.verb}</Button>
	</Form>
	{#if deleteThing.result}
		<p>{text.deleted} <output>{deleteThing.result.deleted}</output></p>
	{/if}
</main>
