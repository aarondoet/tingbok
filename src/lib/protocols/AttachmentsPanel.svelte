<!--
	The attachments of a protocol: each one is a plain download link (it works without JavaScript), with its
	access, type and size. Readers who may upload get a plain multipart form (a POST that returns to the page)
	and a confirmed remove button. Internal attachments are listed only for readers who may read internal parts.
-->
<script lang="ts">
	import {
		A,
		Badge,
		Button,
		ConfirmDialog,
		Field,
		Form,
		Heading,
		Li,
		P,
		Select,
		Ul,
	} from "@tingbok/plugin-sdk/ui";
	import { attachmentPath, attachmentsUrl } from "#lib/attachments.ts";
	import { m } from "#lib/i18n/generated/messages.js";
	import { DeleteAttachment } from "#lib/remote/attachments.schema.ts";
	import { remove } from "#lib/remote/attachments.remote.ts";

	type Props = {
		slug: string;
		protocolId: string;
		attachments: {
			id: string;
			name: string;
			access: "public" | "internal";
			mime: string;
			size: number;
		}[];
		/** The reader may upload and remove attachments. */
		canUpload: boolean;
	};
	let { slug, protocolId, attachments, canUpload }: Props = $props();

	const uid = $props.id();
</script>

<section aria-labelledby="{uid}-heading" class="my-2 grid gap-2">
	<Heading level={2} id="{uid}-heading">{m.attachments_title()}</Heading>
	{#if attachments.length === 0}
		<P>{m.attachments_empty()}</P>
	{:else}
		<Ul>
			{#each attachments as attachment (attachment.id)}
				<Li class="flex flex-wrap items-center gap-2">
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a download link built by attachmentPath() -->
					<A
						href={attachmentPath(slug, attachment.name)}
						class="inline-flex min-h-control items-center pointer-coarse:min-h-touch"
					>
						{attachment.name}
					</A>
					<Badge
						color={attachment.access === "internal" ? "warning" : "neutral"}
					>
						{attachment.access === "internal"
							? m.attachments_access_internal()
							: m.attachments_access_public()}
					</Badge>
					<span class="text-sm">
						{m.attachments_details({
							type: attachment.mime,
							size: attachment.size,
						})}
					</span>
					{#if canUpload}
						<Form form={remove.for(attachment.id).preflight(DeleteAttachment)}>
							{#snippet confirmation({ confirm, abort })}
								<ConfirmDialog
									title={m.attachments_remove_title({ name: attachment.name })}
									confirmLabel={m.attachments_remove_confirm()}
									danger
									onconfirm={confirm}
									onabort={abort}
								>
									{m.attachments_remove_consequence()}
								</ConfirmDialog>
							{/snippet}
							<input
								{...remove
									.for(attachment.id)
									.fields.protocolId.as("hidden", protocolId)}
							/>
							<input
								{...remove
									.for(attachment.id)
									.fields.attachmentId.as("hidden", attachment.id)}
							/>
							<Button
								type="submit"
								color="secondary"
								aria-label={m.attachments_remove_label({
									name: attachment.name,
								})}
							>
								{m.attachments_remove()}
							</Button>
						</Form>
					{/if}
				</Li>
			{/each}
		</Ul>
	{/if}

	{#if canUpload}
		<form
			method="post"
			action={attachmentsUrl(slug)}
			enctype="multipart/form-data"
			class="grid max-w-md gap-2"
		>
			<label class="grid gap-1 text-sm">
				<span>{m.attachments_file()}</span>
				<input type="file" name="file" required />
			</label>
			<Field label={m.attachments_access()}>
				<Select name="access">
					<option value="internal">{m.attachments_access_internal()}</option>
					<option value="public">{m.attachments_access_public()}</option>
				</Select>
			</Field>
			<div>
				<Button type="submit">{m.attachments_upload()}</Button>
			</div>
		</form>
	{/if}
</section>
