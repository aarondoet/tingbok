<!--
	The template editor: the four texts (page, CSS, header, footer) with a live preview of a sample
	protocol, the assets of the current version, the variable reference, "reset to default" and delete.
	Saving, resetting, deleting, removing an asset and uploading one are plain forms, so they work without
	JavaScript; only the live preview needs it (the page then says so).
-->
<script lang="ts">
	import {
		A,
		Alert,
		Button,
		Code,
		ConfirmDialog,
		Details,
		Field,
		Form,
		Heading,
		Input,
		Li,
		P,
		Textarea,
		Ul,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import { resolve } from "$app/paths";
	import {
		preview,
		remove,
		removeAssetForm,
		reset,
		save,
	} from "#lib/remote/templates.remote.ts";
	import {
		RemoveTemplateAsset,
		TemplateRef,
	} from "#lib/remote/templates.schema.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	const { fields } = save;
	/** How a template prints an asset. */
	const assetReference = (name: string) => `{{ assets.${name} }}`;
	const messages = (issues: { message: string }[] | undefined) =>
		issues?.map((issue) => issue.message);

	let html = $state(data.texts.html);
	let css = $state(data.texts.css);
	let header = $state(data.texts.header);
	let footer = $state(data.texts.footer);

	/** The variables a template may use, with what each one holds. */
	const variables = [
		["protocol", m.admin_templates_var_protocol],
		["type", m.admin_templates_var_type],
		["access", m.admin_templates_var_access],
		["frontmatter", m.admin_templates_var_frontmatter],
		["intro", m.admin_templates_var_intro],
		["agenda", m.admin_templates_var_agenda],
		["sections", m.admin_templates_var_sections],
		["body", m.admin_templates_var_body],
		["attendance", m.admin_templates_var_attendance],
		["generated_at", m.admin_templates_var_generated_at],
		["watermark", m.admin_templates_var_watermark],
		["labels", m.admin_templates_var_labels],
		["assets", m.admin_templates_var_assets],
	] as const;

	// Read once, so the texts of a late answer need no request context.
	const workingText = m.admin_templates_preview_working();
	const failedText = m.admin_templates_preview_failed();

	// The live preview: the sample protocol through the texts as they are typed (after a short pause).
	let frame = $state("");
	let previewError = $state("");
	let working = $state(false);
	$effect(() => {
		const texts = { id: data.id, html, css, header, footer };
		const timer = setTimeout(async () => {
			working = true;
			try {
				const result = await preview(texts);
				if (result.ok) {
					frame = result.html;
					previewError = "";
				} else {
					previewError = result.message;
				}
			} catch {
				previewError = failedText;
			} finally {
				working = false;
			}
		}, 400);
		return () => clearTimeout(timer);
	});
</script>

<Heading level={1}>{data.name}</Heading>
<P>
	{m.admin_templates_current({
		version: String(data.version),
		count: String(data.versions),
	})}
</P>
<P>
	<A standalone href={resolve("/(app)/admin/templates")}>
		{m.admin_templates_back()}
	</A>
</P>
{#if data.saved}
	<Alert role="status">{m.admin_templates_saved()}</Alert>
{/if}
{#if data.reset}
	<Alert role="status">{m.admin_templates_was_reset()}</Alert>
{/if}

<div class="grid gap-3 lg:grid-cols-2">
	<form {...save} class="grid content-start gap-2" novalidate>
		<input {...fields.id.as("hidden", data.id)} />
		<Field
			label={m.admin_templates_name()}
			error={messages(fields.name.issues())}
			required
		>
			<Input {...fields.name.as("text", data.name)} />
		</Field>
		<Field
			label={m.admin_templates_html()}
			hint={m.admin_templates_html_hint()}
			error={messages(fields.html.issues())}
		>
			<Textarea
				{...fields.html.as("text", data.texts.html)}
				rows={14}
				class="font-mono"
				oninput={(event) => (html = event.currentTarget.value)}
			/>
		</Field>
		<Field
			label={m.admin_templates_css()}
			error={messages(fields.css.issues())}
		>
			<Textarea
				{...fields.css.as("text", data.texts.css)}
				rows={8}
				class="font-mono"
				oninput={(event) => (css = event.currentTarget.value)}
			/>
		</Field>
		<Field
			label={m.admin_templates_header()}
			hint={m.admin_templates_header_hint()}
			error={messages(fields.header.issues())}
		>
			<Textarea
				{...fields.header.as("text", data.texts.header)}
				rows={4}
				class="font-mono"
				oninput={(event) => (header = event.currentTarget.value)}
			/>
		</Field>
		<Field
			label={m.admin_templates_footer()}
			error={messages(fields.footer.issues())}
		>
			<Textarea
				{...fields.footer.as("text", data.texts.footer)}
				rows={4}
				class="font-mono"
				oninput={(event) => (footer = event.currentTarget.value)}
			/>
		</Field>
		<div>
			<Button>{m.admin_templates_save()}</Button>
		</div>
	</form>

	<section class="grid content-start gap-2" aria-labelledby="preview-heading">
		<Heading level={2} id="preview-heading">
			{m.admin_templates_preview()}
		</Heading>
		<noscript><P>{m.admin_templates_preview_needs_script()}</P></noscript>
		{#if previewError}
			<Alert role="alert">{previewError}</Alert>
		{/if}
		<P role="status" class="text-sm">
			{working ? workingText : ""}
		</P>
		<!-- A sandbox without permissions: the sample page cannot run script or reach the app. -->
		<iframe
			title={m.admin_templates_preview_title()}
			sandbox=""
			srcdoc={frame}
			class="h-[40rem] w-full border border-current bg-white"
		></iframe>
	</section>
</div>

<section class="grid max-w-prose gap-2" aria-labelledby="assets-heading">
	<Heading level={2} id="assets-heading">{m.admin_templates_assets()}</Heading>
	<P>{m.admin_templates_assets_intro()}</P>
	{#if data.assets.length === 0}
		<P>{m.admin_templates_assets_empty()}</P>
	{:else}
		<Ul>
			{#each data.assets as asset (asset.name)}
				<Li>
					<form
						{...removeAssetForm.preflight(RemoveTemplateAsset)}
						class="flex items-center gap-2"
					>
						<input {...removeAssetForm.fields.id.as("hidden", data.id)} />
						<input {...removeAssetForm.fields.name.as("hidden", asset.name)} />
						<Code>{assetReference(asset.name)}</Code>
						<span>
							{m.admin_templates_asset_info({
								mime: asset.mime,
								size: String(asset.size),
							})}
						</span>
						<Button type="submit" color="danger">
							{m.admin_templates_asset_remove({ name: asset.name })}
						</Button>
					</form>
				</Li>
			{/each}
		</Ul>
	{/if}
	<form
		method="post"
		action={resolve("/(app)/admin/templates/[id]/assets", { id: data.id })}
		enctype="multipart/form-data"
		class="grid max-w-md gap-2"
	>
		<label class="grid gap-1 text-sm">
			<span>{m.admin_templates_asset_file()}</span>
			<input type="file" name="file" required />
		</label>
		<Field
			label={m.admin_templates_asset_name()}
			hint={m.admin_templates_asset_name_hint()}
		>
			<Input name="name" />
		</Field>
		<div>
			<Button type="submit">{m.admin_templates_asset_upload()}</Button>
		</div>
	</form>
</section>

<section class="grid max-w-prose gap-2" aria-labelledby="variables-heading">
	<Heading level={2} id="variables-heading">
		{m.admin_templates_variables()}
	</Heading>
	<Details>
		{#snippet summary()}{m.admin_templates_variables_show()}{/snippet}
		<P>{m.admin_templates_variables_intro()}</P>
		<dl class="grid gap-1">
			{#each variables as [name, description] (name)}
				<div>
					<dt><Code>{name}</Code></dt>
					<dd>{description()}</dd>
				</div>
			{/each}
		</dl>
	</Details>
</section>

<section class="grid max-w-prose gap-2" aria-labelledby="danger-heading">
	<Heading level={2} id="danger-heading">{m.admin_templates_danger()}</Heading>
	<Form form={reset.preflight(TemplateRef)}>
		{#snippet confirmation({ confirm, abort })}
			<ConfirmDialog
				title={m.admin_templates_reset_title({ name: data.name })}
				confirmLabel={m.admin_templates_reset_confirm()}
				onconfirm={confirm}
				onabort={abort}
			>
				{m.admin_templates_reset_consequence()}
			</ConfirmDialog>
		{/snippet}
		<input {...reset.fields.id.as("hidden", data.id)} />
		<Button type="submit" color="danger">{m.admin_templates_reset()}</Button>
	</Form>
	<Form form={remove.preflight(TemplateRef)}>
		{#snippet confirmation({ confirm, abort })}
			<ConfirmDialog
				title={m.admin_templates_delete_title({ name: data.name })}
				confirmLabel={m.admin_templates_delete_confirm()}
				confirmName={data.name}
				danger
				onconfirm={confirm}
				onabort={abort}
			>
				{m.admin_templates_delete_consequence()}
			</ConfirmDialog>
		{/snippet}
		<input {...remove.fields.id.as("hidden", data.id)} />
		<Button type="submit" color="danger">{m.admin_templates_delete()}</Button>
	</Form>
</section>
