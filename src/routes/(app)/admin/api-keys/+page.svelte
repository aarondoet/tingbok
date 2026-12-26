<!--
	The API keys (admins): every key with its permissions, status, expiry and last use; a form that
	creates a key (its secret is shown once, in the result) and a revoke button per active key, behind a
	confirmation dialog. Works as plain form posts without JavaScript.
-->
<script lang="ts">
	import {
		Alert,
		Badge,
		Button,
		Checkbox,
		ConfirmDialog,
		Field,
		Form,
		Heading,
		Input,
		P,
		Select,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
	} from "@tingbok/plugin-sdk/ui";
	import HelpLink from "#lib/docs/HelpLink.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import {
		apiKeyScopes,
		apiKeys,
		createApiKey,
		revokeApiKey,
	} from "#lib/remote/api-keys.remote.ts";
	import { RevokeApiKey } from "#lib/remote/api-keys.schema.ts";

	const list = $derived(await apiKeys());
	const choices = $derived(await apiKeyScopes());

	const { fields } = createApiKey;
	const messages = (issues: { message: string }[] | undefined) =>
		issues?.map((issue) => issue.message);

	const labelOf = (id: string): string =>
		choices.find((choice) => choice.id === id)?.label ?? id;

	const statusLabel = {
		active: m.api_keys_status_active,
		expired: m.api_keys_status_expired,
		revoked: m.api_keys_status_revoked,
	} as const;
	const statusColor = {
		active: "success",
		expired: "neutral",
		revoked: "danger",
	} as const;
</script>

<div class="flex flex-wrap items-center justify-between gap-x-3">
	<Heading level={1}>{m.api_keys_title()}</Heading>
	<HelpLink topic="apiKeys" subject={m.api_keys_title()} />
</div>
<P class="max-w-prose">{m.api_keys_intro()}</P>

{#if createApiKey.result}
	<Alert kind="success" role="status" title={m.api_keys_created_title()}>
		<P>{m.api_keys_created_intro()}</P>
		<p>
			<span class="font-medium">{m.api_keys_secret_label()}:</span>
			<code class="break-all">{createApiKey.result.secret}</code>
		</p>
	</Alert>
{/if}

<Table>
	<TableCaption class="sr-only">{m.api_keys_caption()}</TableCaption>
	<TableHead>
		<TableRow>
			<TableHeaderCell>{m.api_keys_column_name()}</TableHeaderCell>
			<TableHeaderCell>{m.api_keys_column_start()}</TableHeaderCell>
			<TableHeaderCell>{m.api_keys_column_scopes()}</TableHeaderCell>
			<TableHeaderCell>{m.api_keys_column_status()}</TableHeaderCell>
			<TableHeaderCell>{m.api_keys_column_expires()}</TableHeaderCell>
			<TableHeaderCell>{m.api_keys_column_last_used()}</TableHeaderCell>
			<TableHeaderCell>{m.api_keys_column_actions()}</TableHeaderCell>
		</TableRow>
	</TableHead>
	<TableBody>
		{#each list as key (key.id)}
			{const revoke = $derived(revokeApiKey.for(key.id))}
			<TableRow>
				<TableCell>{key.name}</TableCell>
				<TableCell><code>{`${key.start}…`}</code></TableCell>
				<TableCell>
					<span class="break-words">
						{key.scopes.map(labelOf).join(", ")}
					</span>
				</TableCell>
				<TableCell>
					<Badge color={statusColor[key.status]}>
						{statusLabel[key.status]()}
					</Badge>
				</TableCell>
				<TableCell>
					{#if key.expiresAt}
						{m.api_keys_time({ at: key.expiresAt })}
					{:else}
						{m.api_keys_expires_never()}
					{/if}
				</TableCell>
				<TableCell>
					{#if key.lastUsedAt}
						{m.api_keys_time({ at: key.lastUsedAt })}
					{:else}
						{m.api_keys_last_used_never()}
					{/if}
				</TableCell>
				<TableCell>
					{#if key.status !== "revoked"}
						<Form form={revoke.preflight(RevokeApiKey)}>
							<input {...revoke.fields.keyId.as("hidden", key.id)} />
							{#snippet confirmation({ confirm, abort })}
								<ConfirmDialog
									title={m.api_keys_revoke_title()}
									confirmLabel={m.api_keys_revoke()}
									danger
									onconfirm={confirm}
									onabort={abort}
								>
									{m.api_keys_revoke_consequence()}
								</ConfirmDialog>
							{/snippet}
							<Button color="danger">{m.api_keys_revoke()}</Button>
						</Form>
					{/if}
				</TableCell>
			</TableRow>
		{:else}
			<TableRow>
				<TableCell colspan={7}>{m.api_keys_none()}</TableCell>
			</TableRow>
		{/each}
	</TableBody>
</Table>

<Heading level={2}>{m.api_keys_create_heading()}</Heading>
<form {...createApiKey} class="grid max-w-md gap-2" novalidate>
	<Field
		label={m.api_keys_field_name()}
		error={messages(fields.name.issues())}
		required
	>
		<Input {...fields.name.as("text")} />
	</Field>
	<Field
		label={m.api_keys_field_scopes()}
		hint={m.api_keys_field_scopes_help()}
		group
		error={messages(fields.scopes.issues())}
	>
		{#each choices as choice (choice.id)}
			<Checkbox {...fields.scopes.as("checkbox", choice.id)}>
				{choice.label}
			</Checkbox>
		{/each}
	</Field>
	<Field
		label={m.api_keys_field_expiry()}
		error={messages(fields.expiry.issues())}
	>
		<Select {...fields.expiry.as("select")}>
			<option value="none">{m.api_keys_expiry_none()}</option>
			<option value="30">{m.api_keys_expiry_30()}</option>
			<option value="90">{m.api_keys_expiry_90()}</option>
			<option value="365">{m.api_keys_expiry_365()}</option>
			<option value="until">{m.api_keys_expiry_until()}</option>
		</Select>
	</Field>
	<Field
		label={m.api_keys_field_until()}
		hint={m.api_keys_field_until_hint()}
		error={messages(fields.until.issues())}
	>
		<Input {...fields.until.as("text")} />
	</Field>
	<div>
		<Button>{m.api_keys_create_submit()}</Button>
	</div>
</form>
