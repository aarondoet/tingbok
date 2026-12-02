<!--
	Test-only: a remote form whose critical action asks with `ConfirmDialog` when JavaScript runs,
	and is sent straight away without it.
-->
<script lang="ts">
	import {
		Button,
		type ConfirmationArgs,
		ConfirmDialog,
		confirmSubmit,
		Heading,
	} from "@tingbok/plugin-sdk/ui";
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

{#snippet confirmDelete({ confirm, abort }: ConfirmationArgs)}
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

<main class="p-2">
	<Heading level={1}>{text.heading}</Heading>
	<form {...deleteThing} {@attach confirmSubmit(confirmDelete)}>
		<input {...deleteThing.fields.name.as("hidden", "Budget")} />
		<Button color="danger">{text.verb}</Button>
	</form>
	{#if deleteThing.result}
		<p>{text.deleted} <output>{deleteThing.result.deleted}</output></p>
	{/if}
</main>
