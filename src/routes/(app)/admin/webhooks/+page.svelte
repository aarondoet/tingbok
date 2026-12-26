<!--
	The webhook endpoints (admins): every endpoint with its events, state and delivery counts; a form
	that adds one (its secret is shown once, in the result); per endpoint, a form that changes it, a
	button that replaces its secret and one that deletes it (both behind a confirmation dialog), and its
	delivery log. Works as plain form posts without JavaScript.
-->
<script lang="ts">
	import {
		Alert,
		Button,
		Checkbox,
		ConfirmDialog,
		Field,
		Form,
		Heading,
		Input,
		P,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
		Badge,
	} from "@tingbok/plugin-sdk/ui";
	import HelpLink from "#lib/docs/HelpLink.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import {
		createWebhook,
		deleteWebhook,
		rotateWebhookSecret,
		updateWebhook,
		webhookEndpoints,
		webhookEventChoices,
	} from "#lib/remote/webhooks.remote.ts";
	import {
		EndpointEditForm,
		EndpointRef,
	} from "#lib/remote/webhooks.schema.ts";
	import DeliveryLog from "./DeliveryLog.svelte";

	const list = $derived(await webhookEndpoints());
	const choices = $derived(await webhookEventChoices());

	const { fields } = createWebhook;
	const messages = (issues: { message: string }[] | undefined) =>
		issues?.map((issue) => issue.message);
</script>

<div class="flex flex-wrap items-center justify-between gap-x-3">
	<Heading level={1}>{m.webhooks_title()}</Heading>
	<HelpLink topic="webhooks" subject={m.webhooks_title()} />
</div>
<P class="max-w-prose">{m.webhooks_intro()}</P>

{#if createWebhook.result}
	<Alert kind="success" role="status" title={m.webhooks_created_title()}>
		<P>{m.webhooks_created_intro()}</P>
		<p>
			<span class="font-medium">{m.webhooks_secret_label()}:</span>
			<code class="break-all">{createWebhook.result.secret}</code>
		</p>
	</Alert>
{/if}
{#if rotateWebhookSecret.result}
	<Alert kind="success" role="status" title={m.webhooks_created_title()}>
		<P>{m.webhooks_created_intro()}</P>
		<p>
			<span class="font-medium">{m.webhooks_secret_label()}:</span>
			<code class="break-all">{rotateWebhookSecret.result}</code>
		</p>
	</Alert>
{/if}

<Table>
	<TableCaption class="sr-only">{m.webhooks_caption()}</TableCaption>
	<TableHead>
		<TableRow>
			<TableHeaderCell>{m.webhooks_column_url()}</TableHeaderCell>
			<TableHeaderCell>{m.webhooks_column_events()}</TableHeaderCell>
			<TableHeaderCell>{m.webhooks_column_state()}</TableHeaderCell>
			<TableHeaderCell>{m.webhooks_column_deliveries()}</TableHeaderCell>
			<TableHeaderCell>{m.webhooks_column_actions()}</TableHeaderCell>
		</TableRow>
	</TableHead>
	<TableBody>
		{#each list as endpoint (endpoint.id)}
			{const rotate = $derived(rotateWebhookSecret.for(endpoint.id))}
			{const remove = $derived(deleteWebhook.for(endpoint.id))}
			<TableRow>
				<TableCell><span class="break-all">{endpoint.url}</span></TableCell>
				<TableCell>
					<span class="break-words">{endpoint.events.join(", ")}</span>
				</TableCell>
				<TableCell>
					<Badge color={endpoint.enabled ? "success" : "neutral"}>
						{endpoint.enabled
							? m.webhooks_state_enabled()
							: m.webhooks_state_disabled()}
					</Badge>
				</TableCell>
				<TableCell>
					{m.webhooks_counts({
						pending: String(endpoint.pendingCount),
						dead: String(endpoint.deadCount),
					})}
				</TableCell>
				<TableCell>
					<Form form={rotate.preflight(EndpointRef)}>
						<input {...rotate.fields.endpointId.as("hidden", endpoint.id)} />
						{#snippet confirmation({ confirm, abort })}
							<ConfirmDialog
								title={m.webhooks_rotate_title()}
								confirmLabel={m.webhooks_rotate_confirm()}
								danger
								onconfirm={confirm}
								onabort={abort}
							>
								{m.webhooks_rotate_consequence()}
							</ConfirmDialog>
						{/snippet}
						<Button>{m.webhooks_rotate()}</Button>
					</Form>
					<Form form={remove.preflight(EndpointRef)}>
						<input {...remove.fields.endpointId.as("hidden", endpoint.id)} />
						{#snippet confirmation({ confirm, abort })}
							<ConfirmDialog
								title={m.webhooks_delete_title()}
								confirmLabel={m.webhooks_delete_confirm()}
								danger
								onconfirm={confirm}
								onabort={abort}
							>
								{m.webhooks_delete_consequence()}
							</ConfirmDialog>
						{/snippet}
						<Button color="danger">{m.webhooks_delete()}</Button>
					</Form>
				</TableCell>
			</TableRow>
		{:else}
			<TableRow>
				<TableCell colspan={5}>{m.webhooks_none()}</TableCell>
			</TableRow>
		{/each}
	</TableBody>
</Table>

{#each list as endpoint (endpoint.id)}
	{const edit = $derived(updateWebhook.for(endpoint.id))}
	<details
		class="mt-2"
		open={edit.result !== undefined || Boolean(edit.fields.allIssues()?.length)}
	>
		<summary>{m.webhooks_edit_summary({ url: endpoint.url })}</summary>
		{#if edit.result}
			<P role="status">{m.webhooks_saved()}</P>
		{/if}
		<Form form={edit.preflight(EndpointEditForm)}>
			<input {...edit.fields.endpointId.as("hidden", endpoint.id)} />
			<Field
				label={m.webhooks_form_url()}
				hint={m.webhooks_form_url_help()}
				error={messages(edit.fields.url.issues())}
				required
			>
				<Input {...edit.fields.url.as("url", endpoint.url)} />
			</Field>
			<Field
				label={m.webhooks_form_events()}
				group
				error={messages(edit.fields.events.issues())}
			>
				{#each choices as choice (choice)}
					<Checkbox
						{...edit.fields.events.as(
							"checkbox",
							choice,
							endpoint.events.includes(choice),
						)}
					>
						{choice}
					</Checkbox>
				{/each}
			</Field>
			<Checkbox {...edit.fields.enabled.as("checkbox", endpoint.enabled)}>
				{m.webhooks_form_enabled()}
			</Checkbox>
			<div>
				<Button>{m.webhooks_form_save()}</Button>
			</div>
		</Form>
	</details>
	<DeliveryLog endpointId={endpoint.id} />
{/each}

<Heading level={2}>{m.webhooks_create_heading()}</Heading>
<form {...createWebhook} class="grid max-w-md gap-2" novalidate>
	<Field
		label={m.webhooks_form_url()}
		hint={m.webhooks_form_url_help()}
		error={messages(fields.url.issues())}
		required
	>
		<Input {...fields.url.as("url")} />
	</Field>
	<Field
		label={m.webhooks_form_events()}
		group
		error={messages(fields.events.issues())}
	>
		{#each choices as choice (choice)}
			<Checkbox {...fields.events.as("checkbox", choice)}>
				{choice}
			</Checkbox>
		{/each}
	</Field>
	<Checkbox {...fields.enabled.as("checkbox", true)}>
		{m.webhooks_form_enabled()}
	</Checkbox>
	<div>
		<Button>{m.webhooks_form_create()}</Button>
	</div>
</form>
