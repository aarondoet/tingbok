<!--
	Gallery: two critical actions that ask first with `requestConfirmation`, one of them only once
	the name is typed. The root layout renders the open confirmations (`Confirmations`). A remote
	form asks through the `confirmation` snippet of `Form` instead.
-->
<script lang="ts">
	import {
		type ConfirmationSnippet,
		requestConfirmation,
	} from "@aarondoet/svelte-enhanced-form";
	import Button from "./Button.svelte";
	import ConfirmDialog from "./ConfirmDialog.svelte";

	let log = $state<string[]>([]);

	async function remove() {
		log.push((await requestConfirmation(confirmDelete)) ? "deleted" : "kept");
	}

	async function purge() {
		log.push(
			(await requestConfirmation(confirmPurge, "Todos")) ? "purged" : "kept",
		);
	}
</script>

{#snippet confirmDelete({ confirm, abort }: Parameters<ConfirmationSnippet>[0])}
	<ConfirmDialog
		title="Delete the protocol “Budget 2027”?"
		confirmLabel="Delete protocol"
		danger
		onconfirm={confirm}
		onabort={abort}
	>
		Its text, history and attachments are deleted for good.
	</ConfirmDialog>
{/snippet}

{#snippet confirmPurge({
	confirm,
	abort,
	data,
}: Parameters<ConfirmationSnippet<string>>[0])}
	<ConfirmDialog
		title={`Purge the data of “${data}”?`}
		confirmLabel="Purge data"
		confirmName={data}
		danger
		onconfirm={confirm}
		onabort={abort}
	>
		Every todo of every protocol is deleted.
	</ConfirmDialog>
{/snippet}

<div class="flex gap-1">
	<Button color="danger" onclick={remove}>Delete protocol</Button>
	<Button color="secondary" onclick={purge}>Purge todos</Button>
</div>
<p data-testid="log">{log.join(", ")}</p>
