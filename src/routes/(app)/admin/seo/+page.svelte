<!--
	Search engines and sharing: the site name, the descriptions, the share image and the favicon, the
	instance default for indexing (read-only) and a preview of robots.txt. Plain forms, so it also works
	without JavaScript; the files go through a multipart form because they do not travel through remote
	functions.
-->
<script lang="ts">
	import {
		Alert,
		Button,
		ConfirmDialog,
		Field,
		Form,
		Heading,
		Input,
		P,
		Textarea,
	} from "@tingbok/plugin-sdk/ui";
	import HelpLink from "#lib/docs/HelpLink.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import { removeImage, saveSeo } from "#lib/remote/seo.remote.ts";
	import { RemoveSeoAsset } from "#lib/remote/seo.schema.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	const { fields } = saveSeo;
	const messages = (issues: { message: string }[] | undefined) =>
		issues?.map((issue) => issue.message);
	const refusalText = {
		"too-large": m.seo_admin_error_too_large,
		"not-an-image": m.seo_admin_error_not_an_image,
		"wrong-type": m.seo_admin_error_wrong_type,
		"too-small": m.seo_admin_error_too_small,
		"not-square": m.seo_admin_error_not_square,
		"svg-rejected": m.seo_admin_error_svg_rejected,
		changed: m.seo_admin_error_changed,
	};
</script>

<div class="flex flex-wrap items-center justify-between gap-x-3">
	<Heading level={1}>{m.seo_admin_title()}</Heading>
	<HelpLink topic="searchEngines" subject={m.seo_admin_title()} />
</div>
<P class="max-w-prose">{m.seo_admin_intro()}</P>
{#if data.saved}
	<Alert role="status">{m.seo_admin_saved()}</Alert>
{/if}
{#if data.refusal}
	<Alert role="alert">{refusalText[data.refusal]()}</Alert>
{/if}

<form {...saveSeo} class="grid max-w-md gap-2" novalidate>
	<Field
		label={m.seo_admin_site_name()}
		hint={m.seo_admin_site_name_hint()}
		error={messages(fields.siteName.issues())}
		required
	>
		<Input {...fields.siteName.as("text", data.siteName)} maxlength={80} />
	</Field>
	<Field
		label={m.seo_admin_description_en()}
		hint={m.seo_admin_description_hint()}
		error={messages(fields.descriptionEn.issues())}
	>
		<Textarea
			{...fields.descriptionEn.as("text", data.descriptionEn)}
			rows={3}
		/>
	</Field>
	<Field
		label={m.seo_admin_description_de()}
		error={messages(fields.descriptionDe.issues())}
	>
		<Textarea
			{...fields.descriptionDe.as("text", data.descriptionDe)}
			rows={3}
		/>
	</Field>
	<Field
		label={m.seo_admin_alt_en()}
		error={messages(fields.imageAltEn.issues())}
	>
		<Input {...fields.imageAltEn.as("text", data.imageAltEn)} />
	</Field>
	<Field
		label={m.seo_admin_alt_de()}
		error={messages(fields.imageAltDe.issues())}
	>
		<Input {...fields.imageAltDe.as("text", data.imageAltDe)} />
	</Field>
	<div><Button type="submit">{m.seo_admin_save()}</Button></div>
</form>

{#snippet upload(part: "image" | "favicon", accept: string)}
	<form
		method="post"
		action="/admin/seo/upload"
		enctype="multipart/form-data"
		class="grid max-w-md gap-2"
	>
		<input type="hidden" name="part" value={part} />
		<label class="grid gap-1 text-sm">
			<span>{m.seo_admin_file()}</span>
			<input type="file" name="file" {accept} required />
		</label>
		<div><Button type="submit">{m.seo_admin_upload()}</Button></div>
	</form>
{/snippet}

{#snippet remove(part: "image" | "favicon")}
	<Form form={removeImage.for(part).preflight(RemoveSeoAsset)}>
		{#snippet confirmation({ confirm, abort })}
			<ConfirmDialog
				title={m.seo_admin_remove_title()}
				confirmLabel={m.seo_admin_remove_confirm()}
				danger
				onconfirm={confirm}
				onabort={abort}
			>
				{m.seo_admin_remove_consequence()}
			</ConfirmDialog>
		{/snippet}
		<input {...removeImage.for(part).fields.part.as("hidden", part)} />
		<Button type="submit" color="secondary">{m.seo_admin_remove()}</Button>
	</Form>
{/snippet}

<section class="my-2 grid gap-2" aria-labelledby="seo-image">
	<Heading level={2} id="seo-image">{m.seo_admin_image_heading()}</Heading>
	<P class="max-w-prose text-sm">{m.seo_admin_image_hint()}</P>
	{#if data.image}
		<P>
			{m.seo_admin_image_current({
				width: String(data.image.width),
				height: String(data.image.height),
			})}
		</P>
		{@render remove("image")}
	{:else}
		<P>{m.seo_admin_image_default()}</P>
	{/if}
	{@render upload("image", "image/png,image/jpeg")}
</section>

<section class="my-2 grid gap-2" aria-labelledby="seo-favicon">
	<Heading level={2} id="seo-favicon">{m.seo_admin_favicon_heading()}</Heading>
	<P class="max-w-prose text-sm">{m.seo_admin_favicon_hint()}</P>
	{#if data.favicon}
		<P>{m.seo_admin_favicon_current()}</P>
		{@render remove("favicon")}
	{:else}
		<P>{m.seo_admin_favicon_default()}</P>
	{/if}
	{@render upload("favicon", "image/svg+xml,image/png")}
</section>

<section class="my-2 grid gap-2" aria-labelledby="seo-instance">
	<Heading level={2} id="seo-instance">
		{m.seo_admin_instance_heading()}
	</Heading>
	<P class="max-w-prose">
		{data.instanceNoindex
			? m.seo_admin_instance_noindex()
			: m.seo_admin_instance_index()}
	</P>
</section>

<section class="my-2 grid gap-2" aria-labelledby="seo-robots">
	<Heading level={2} id="seo-robots">{m.seo_admin_robots_heading()}</Heading>
	<P class="max-w-prose text-sm">{m.seo_admin_robots_hint()}</P>
	<!-- A scrollable region must be reachable by keyboard. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<pre
		class="overflow-x-auto rounded border border-border p-2 text-sm"
		tabindex="0">{data.robots}</pre>
</section>
