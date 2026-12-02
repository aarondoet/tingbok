<!--
	Gallery: a form that confirms before it is sent, a plain button that asks first, and a
	confirmation that needs the name typed. The root layout renders the open confirmations.
-->
<script lang="ts">
	import Button from "./Button.svelte";
	import ConfirmDialog from "./ConfirmDialog.svelte";
	import {
		type ConfirmationSnippet,
		confirmSubmit,
		requestConfirmation,
	} from "./confirmations.svelte.ts";

	let log = $state<string[]>([]);

	function onsubmit(event: SubmitEvent) {
		event.preventDefault();
		log.push(`submitted ${(event.submitter as HTMLButtonElement).value}`);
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

<form
	class="flex gap-1"
	{onsubmit}
	{@attach confirmSubmit(confirmDelete, {
		when: (submitter) => submitter?.getAttribute("value") === "delete",
	})}
>
	<Button name="action" value="save">Save</Button>
	<Button name="action" value="delete" color="danger">Delete protocol</Button>
	<Button type="button" color="secondary" onclick={purge}>Purge todos</Button>
</form>
<p data-testid="log">{log.join(", ")}</p>
