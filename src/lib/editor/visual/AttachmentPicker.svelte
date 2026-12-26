<!--
	The attachment picker of the visual editor (SPEC §4.16): the images attached to the protocol, one
	of which the editor inserts, and an upload that inserts the images it stores. Only images that can be
	embedded are listed; another attachment cannot be shown in a protocol. The dialog keeps the focus
	while it is open and gives it back when it closes.
-->
<script lang="ts">
	import { Button, Modal, P } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import { type AttachmentEntry, embeddable } from "#lib/syntax/images.ts";

	type Props = {
		/** The attachments the reader may see. */
		attachments: readonly AttachmentEntry[];
		/** Stores the files as attachments and answers the ones stored; absent when the user may not upload. */
		onUpload?: (files: File[]) => Promise<readonly { name: string }[]>;
		/** The names of the chosen images: one attachment, or the images the upload stored. */
		onPick: (names: string[]) => void;
		onclose: () => void;
	};

	let { attachments, onUpload, onPick, onclose }: Props = $props();

	let open = $state(true);
	const images = $derived(
		attachments.filter((entry) => embeddable(entry.mime)),
	);

	/** Stores the chosen files and inserts the images that were stored. */
	async function upload(
		event: Event,
		store: (files: File[]) => Promise<readonly { name: string }[]>,
	): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const files = Array.from(input.files!);
		input.value = "";
		const stored = await store(files);
		if (stored.length > 0) {
			onPick(stored.map((entry) => entry.name));
		}
	}
</script>

<Modal bind:open title={m.attachment_picker_title()} {onclose}>
	<div class="grid gap-3">
		<P>{m.attachment_picker_intro()}</P>
		{#if images.length === 0}
			<P>{m.attachment_picker_empty()}</P>
		{:else}
			<ul aria-label={m.attachment_picker_list()} class="grid gap-2">
				{#each images as image (image.name)}
					<li class="flex flex-wrap items-center gap-2">
						<Button
							type="button"
							color="secondary"
							onclick={() => onPick([image.name])}
						>
							{image.name}
						</Button>
						<span>
							{image.access === "public"
								? m.attachments_access_public()
								: m.attachments_access_internal()}
						</span>
					</li>
				{/each}
			</ul>
		{/if}
		{#if onUpload}
			{const store = $derived(onUpload)}
			<label class="grid gap-1">
				<span>{m.attachment_picker_upload()}</span>
				<input
					type="file"
					multiple
					accept="image/png,image/jpeg,image/gif,image/webp"
					onchange={(event) => upload(event, store)}
				/>
			</label>
		{/if}
	</div>
</Modal>
