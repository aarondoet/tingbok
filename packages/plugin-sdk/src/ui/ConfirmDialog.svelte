<!--
	The confirmation of a critical action (deleting, unpublishing, revoking, …), built on `Modal`.
	It opens when it is rendered. The `title` and the consequence (`children`) name the object and
	what happens; the confirm button carries the verb (`confirmLabel`, e.g. "Delete protocol"),
	never "OK". The focus starts on Cancel. `danger` styles destructive actions. With
	`confirmName`, the confirm button stays disabled until that name is typed.

	`onconfirm` is called at most once, and only by the confirm button; Cancel, the close button
	and Escape call `onabort` instead. Shaped to be rendered from the `confirmation` snippet of
	`Form` or from `requestConfirmation()`: `<ConfirmDialog onconfirm={confirm} onabort={abort} … />`.
	The server never relies on it.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import cancel from "virtual:i18n/m/ui_cancel";
	import typeName from "virtual:i18n/m/ui_confirm_type_name";
	import Button from "./Button.svelte";
	import Field from "./Field.svelte";
	import Input from "./Input.svelte";
	import Modal from "./Modal.svelte";

	type Props = {
		/** Names the object and the action ("Delete the protocol “Budget 2027”?"). */
		title: string;
		/** The verb of the confirm button ("Delete protocol"). */
		confirmLabel: string;
		/** Destructive actions: the confirm button in the danger colour. */
		danger?: boolean;
		/** Typing this exact name enables the confirm button (for the highest-impact actions). */
		confirmName?: string;
		onconfirm: () => void;
		onabort: () => void;
		/** The consequence of the action. */
		children: Snippet;
	};
	const {
		title,
		confirmLabel,
		danger = false,
		confirmName,
		onconfirm,
		onabort,
		children,
	}: Props = $props();

	const uid = $props.id();
	let open = $state(true);
	let typed = $state("");
	let settled = false;
	const blocked = $derived(confirmName !== undefined && typed !== confirmName);

	function settle(confirmed: boolean) {
		if (settled) return;
		settled = true;
		if (confirmed) onconfirm();
		else onabort();
	}

	function confirm(event: SubmitEvent) {
		event.preventDefault();
		if (blocked) return;
		settle(true);
		open = false;
	}

	function abort() {
		settle(false);
	}

	function onCancel() {
		open = false;
	}
</script>

<Modal bind:open {title} onclose={abort}>
	<form id={`${uid}-form`} class="flex flex-col gap-2" onsubmit={confirm}>
		<div>{@render children()}</div>
		{#if confirmName !== undefined}
			<Field label={typeName({ name: confirmName })}>
				<Input bind:value={typed} autocomplete="off" spellcheck="false" />
			</Field>
		{/if}
	</form>
	{#snippet footer()}
		<!-- The focus starts on Cancel, the safe choice. -->
		<Button type="button" color="secondary" autofocus onclick={onCancel}>
			{cancel()}
		</Button>
		<Button
			type="submit"
			form={`${uid}-form`}
			color={danger ? "danger" : "primary"}
			disabled={blocked}
		>
			{confirmLabel}
		</Button>
	{/snippet}
</Modal>
