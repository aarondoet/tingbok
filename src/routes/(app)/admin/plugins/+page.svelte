<!--
	The plugin admin: every bundled plugin with its status (text and colour), the reasons it cannot
	run, its warnings, suggestions and dependencies, and the changes an admin makes: enable, disable
	(confirmed) and, for a disabled plugin with data, remove its data (confirmed by typing its id).
	Each change applies on every instance; open pages pick it up on their next navigation. An enable or
	disable reloads this page, so it is reported from the URL (`data.change`).
-->
<script lang="ts">
	import {
		Alert,
		Badge,
		Button,
		Code,
		ConfirmDialog,
		Form,
		Heading,
		Li,
		P,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
		Ul,
	} from "@tingbok/plugin-sdk/ui";
	import HelpLink from "#lib/docs/HelpLink.svelte";
	import { lazy, RUNTIME_CONTEXT, Slot } from "@tingbok/plugin-sdk/client";
	import { namedLanguages } from "#lib/i18n/language-names.ts";
	import { getContext, onMount } from "svelte";
	import type { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
	import { failureText } from "#lib/errors.ts";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { SettingsIssue } from "@tingbok/plugin-sdk/runtime";
	import {
		disable,
		enable,
		purge,
		saveGlobalSettings,
	} from "#lib/remote/plugins.remote.ts";
	import { DisablePlugin, PluginRef } from "#lib/remote/plugins.schema.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	// Custom controls of settings fields (`widget`) come from the plugins' client entries.
	const runtime = getContext<ClientRuntime | undefined>(RUNTIME_CONTEXT);

	const SettingsForm = lazy(
		() => import("#lib/components/on-demand/settings-form.ts"),
	);

	// The settings form needs JavaScript: it stays hidden until the page has mounted in the browser, so
	// without JavaScript only the notice is shown.
	let hydrated = $state(false);
	onMount(() => {
		hydrated = true;
	});

	// The settings form's problems and saved state, per plugin, after its last save.
	let issues: Record<string, SettingsIssue[]> = $state({});
	let saved: Record<string, boolean> = $state({});

	// The reason an enable was refused, per plugin: it stays beside the plugin, not on the error page.
	let refusals: Record<string, string> = $state({});

	/** The enhancer of a plugin's enable form: a refusal is shown beside the plugin. */
	function enableFor(id: string) {
		return async (form: { submit: () => PromiseLike<unknown> }) => {
			refusals = { ...refusals, [id]: "" };
			try {
				await form.submit();
			} catch (caught) {
				refusals = { ...refusals, [id]: failureText(caught) };
			}
		};
	}

	/** The settings form's text for a key: the server resolved every key of the plugin's fields. */
	function textOf(texts: Record<string, string>): (key: string) => string {
		return (key) => texts[key]!;
	}

	/** The id of a plugin's settings section heading, which its section is labelled by. */
	function settingsIdOf(id: string): string {
		return `settings-${id}`;
	}

	/** The problems the settings form shows for a plugin after its last save. */
	function issuesOf(id: string): SettingsIssue[] {
		return issues[id] ?? [];
	}

	/** The save handler of a plugin's settings form. */
	function saveFor(
		id: string,
	): (patch: Record<string, unknown>) => Promise<void> {
		return (patch) => save(id, patch);
	}

	async function save(id: string, patch: Record<string, unknown>) {
		const result = await saveGlobalSettings({ id, patch });
		issues = { ...issues, [id]: result.issues };
		saved = { ...saved, [id]: result.issues.length === 0 };
	}

	const statusText = {
		running: () => m.admin_plugins_status_running(),
		disabled: () => m.admin_plugins_status_disabled(),
		blocked: () => m.admin_plugins_status_blocked(),
	} as const;
	const statusColor = {
		running: "success",
		disabled: "neutral",
		blocked: "danger",
	} as const;

	// The update check's results: the text names the status, the colour only emphasises it.
	const updateText = {
		current: () => m.admin_plugin_updates_status_current(),
		newer: () => m.admin_plugin_updates_status_newer(),
		"not-checked": () => m.admin_plugin_updates_status_not_checked(),
		error: () => m.admin_plugin_updates_status_error(),
		unchecked: () => m.admin_plugin_updates_status_unchecked(),
	} as const;
	const updateColor = {
		current: "success",
		newer: "warning",
		"not-checked": "neutral",
		error: "danger",
		unchecked: "neutral",
	} as const;
</script>

{#snippet disableForm(
	plugin: PageProps["data"]["plugins"][number],
	refused: string | undefined,
)}
	{#if refused}
		<Alert kind="danger" role="alert">
			{m.admin_plugins_disable_refused({ reason: refused })}
		</Alert>
	{/if}
	<Form form={disable.for(plugin.id).preflight(DisablePlugin)}>
		{#snippet confirmation({ confirm, abort })}
			<ConfirmDialog
				title={m.admin_plugins_disable_title({
					title: plugin.title,
				})}
				confirmLabel={m.admin_plugins_disable_confirm()}
				danger
				onconfirm={confirm}
				onabort={abort}
			>
				<p>{m.admin_plugins_disable_consequence()}</p>
				{#if refused}<p>{refused}</p>{/if}
				{#if plugin.degradedDependents.length > 0}
					<p>
						{m.admin_plugins_disable_degrades({
							names: plugin.degradedDependents.join(", "),
						})}
					</p>
				{/if}
			</ConfirmDialog>
		{/snippet}
		<input {...disable.for(plugin.id).fields.id.as("hidden", plugin.id)} />
		{#if refused}
			<input {...disable.for(plugin.id).fields.force.as("hidden", "yes")} />
		{/if}
		<Button
			type="submit"
			aria-label={refused
				? m.admin_plugins_disable_force_label({
						title: plugin.title,
					})
				: m.admin_plugins_disable_label({ title: plugin.title })}
		>
			{refused ? m.admin_plugins_disable_force() : m.admin_plugins_disable()}
		</Button>
	</Form>
{/snippet}

<div class="flex flex-col gap-2">
	<div class="flex flex-wrap items-center justify-between gap-x-3">
		<Heading level={1}>{m.admin_plugins_title()}</Heading>
		<HelpLink topic="plugins" subject={m.admin_plugins_title()} />
	</div>
	<P class="max-w-prose">{m.admin_plugins_intro()}</P>

	{#if data.plugins.length === 0}
		<P>{m.admin_plugins_none()}</P>
	{:else}
		<Table>
			<TableCaption class="sr-only">{m.admin_plugins_caption()}</TableCaption>
			<TableHead>
				<TableRow>
					<TableHeaderCell>{m.admin_plugins_column_plugin()}</TableHeaderCell>
					<TableHeaderCell>{m.admin_plugins_column_status()}</TableHeaderCell>
					<TableHeaderCell>{m.admin_plugins_column_actions()}</TableHeaderCell>
				</TableRow>
			</TableHead>
			<TableBody>
				{#each data.plugins as plugin (plugin.id)}
					<TableRow>
						<TableCell>
							<div class="font-medium">{plugin.title}</div>
							<div class="text-muted">{plugin.description}</div>
							<Code class="break-all">{plugin.id}</Code>
							<div>{m.admin_plugins_version({ version: plugin.version })}</div>
							{#if plugin.installedVersion && plugin.installedVersion !== plugin.version}
								<div class="text-muted">
									{m.admin_plugins_enabled_version({
										version: plugin.installedVersion,
									})}
								</div>
							{/if}
							{#if plugin.dependencies.length > 0}
								<div class="font-medium">{m.admin_plugins_dependencies()}</div>
							{/if}
							{#each plugin.dependencies as dependency (dependency.relation)}
								<div>
									<span>{dependency.relation}</span>
									<span class="text-muted">{dependency.state}</span>
								</div>
							{:else}
								<div class="text-muted">
									{m.admin_plugins_dependencies_none()}
								</div>
							{/each}
							{#if plugin.dependents.length > 0}
								<div class="text-muted">
									{m.admin_plugins_dependents({
										names: plugin.dependents.join(", "),
									})}
								</div>
							{/if}
							{#if plugin.datasetAccess}
								<div class="text-muted">{plugin.datasetAccess}</div>
							{/if}
							{#each plugin.protocolAccess as access (access)}
								<div class="text-muted">{access}</div>
							{/each}
							{#if plugin.reasons.length > 0}
								<Ul>
									{#each plugin.reasons as reason, index (index)}
										<Li>{reason}</Li>
									{/each}
								</Ul>
							{/if}
							{#if plugin.warnings.length > 0}
								<Ul>
									{#each plugin.warnings as warning, index (index)}
										<Li>{warning}</Li>
									{/each}
								</Ul>
							{/if}
							{#if plugin.hints.length > 0}
								<Ul>
									{#each plugin.hints as hint, index (index)}
										<Li>{hint}</Li>
									{/each}
								</Ul>
							{/if}
						</TableCell>
						<TableCell>
							<Badge color={statusColor[plugin.status]}>
								{statusText[plugin.status]()}
							</Badge>
						</TableCell>
						<TableCell>
							{#if plugin.enabled}
								{const refused = $derived(
									disable.for(plugin.id).result?.refused,
								)}
								{@render disableForm(plugin, refused)}
							{:else}
								{const purged = $derived(purge.for(plugin.id).result)}
								<Form
									form={enable.for(plugin.id)}
									enhance={enableFor(plugin.id)}
								>
									<input
										{...enable.for(plugin.id).fields.id.as("hidden", plugin.id)}
									/>
									<Button
										type="submit"
										aria-label={m.admin_plugins_enable_label({
											title: plugin.title,
										})}
									>
										{m.admin_plugins_enable()}
									</Button>
								</Form>
								{#if refusals[plugin.id]}
									<Alert kind="danger" role="alert">
										{refusals[plugin.id]}
									</Alert>
								{/if}
								{#if plugin.hasData}
									<P>{m.admin_plugins_purge_hint()}</P>
									<Form form={purge.for(plugin.id).preflight(PluginRef)}>
										{#snippet confirmation({ confirm, abort })}
											<ConfirmDialog
												title={m.admin_plugins_purge_title({
													title: plugin.title,
												})}
												confirmLabel={m.admin_plugins_purge_confirm()}
												confirmName={plugin.id}
												danger
												onconfirm={confirm}
												onabort={abort}
											>
												{m.admin_plugins_purge_consequence()}
											</ConfirmDialog>
										{/snippet}
										<input
											{...purge
												.for(plugin.id)
												.fields.id.as("hidden", plugin.id)}
										/>
										<Button type="submit" color="danger">
											{m.admin_plugins_purge()}
										</Button>
									</Form>
								{/if}
								{#if purged}
									<P role="status">
										{m.admin_plugins_purged({ title: plugin.title })}
									</P>
								{/if}
							{/if}
							{#if data.change?.id === plugin.id && data.change.enabled === plugin.enabled}
								<P role="status">
									{plugin.enabled
										? m.admin_plugins_enabled({ title: plugin.title })
										: m.admin_plugins_disabled({ title: plugin.title })}
								</P>
								{#if data.change.also.length > 0}
									<P>
										{plugin.enabled
											? m.admin_plugins_cascade_start({
													names: data.change.also.join(", "),
												})
											: m.admin_plugins_cascade_stop({
													names: data.change.also.join(", "),
												})}
									</P>
								{/if}
							{/if}
						</TableCell>
					</TableRow>
				{/each}
			</TableBody>
		</Table>
	{/if}

	{#if data.updates !== undefined}
		<section
			aria-labelledby="plugin-updates-heading"
			class="flex flex-col gap-2"
		>
			<Heading level={2} id="plugin-updates-heading">
				{m.admin_plugin_updates_title()}
			</Heading>
			<P class="max-w-prose">{m.admin_plugin_updates_intro()}</P>
			{#if data.updates.length === 0}
				<P>{m.admin_plugin_updates_none()}</P>
			{:else}
				<Table>
					<TableCaption class="sr-only">
						{m.admin_plugin_updates_caption()}
					</TableCaption>
					<TableHead>
						<TableRow>
							<TableHeaderCell>
								{m.admin_plugin_updates_column_plugin()}
							</TableHeaderCell>
							<TableHeaderCell>
								{m.admin_plugin_updates_column_result()}
							</TableHeaderCell>
						</TableRow>
					</TableHead>
					<TableBody>
						{#each data.updates as update (update.specifier)}
							<TableRow>
								<TableCell>
									<Code class="break-all">{update.specifier}</Code>
								</TableCell>
								<TableCell>
									<div>
										<Badge color={updateColor[update.status]}>
											{updateText[update.status]()}
										</Badge>
									</div>
									{#if update.pinned !== undefined && update.newest !== undefined}
										<div>
											{m.admin_plugin_updates_versions({
												pinned: update.pinned,
												newest: update.newest,
											})}
										</div>
									{/if}
									{#if update.released !== undefined}
										<div class="text-muted">
											{m.admin_plugin_updates_released({
												date: update.released,
											})}
										</div>
									{/if}
									{#if update.detail !== undefined}
										<div class="text-muted">{update.detail}</div>
									{/if}
								</TableCell>
							</TableRow>
						{/each}
					</TableBody>
				</Table>
			{/if}
		</section>
	{/if}

	<section
		aria-labelledby="plugin-settings-heading"
		class="flex flex-col gap-2"
	>
		<Heading level={2} id="plugin-settings-heading">
			{m.admin_plugins_settings()}
		</Heading>
		{#if Object.keys(data.settings).length === 0}
			<P>{m.admin_plugins_settings_none()}</P>
		{:else}
			<noscript>
				<P>{m.admin_plugins_settings_noscript()}</P>
			</noscript>
			<div hidden={!hydrated}>
				{#each data.plugins as plugin (plugin.id)}
					{const settings = $derived(data.settings[plugin.id])}
					{#if settings}
						<section
							aria-labelledby={settingsIdOf(plugin.id)}
							class="flex flex-col gap-2"
						>
							<Heading level={3} id={settingsIdOf(plugin.id)}>
								{plugin.title}
							</Heading>
							<SettingsForm
								fields={settings.fields}
								values={settings.values}
								secrets={settings.secrets}
								text={textOf(settings.texts)}
								issues={issuesOf(plugin.id)}
								languages={namedLanguages(
									data.languages
										.filter((option) => !option.disabled)
										.map(({ locale }) => locale),
								)}
								widgets={runtime?.settingWidgets() ?? []}
								onsave={saveFor(plugin.id)}
							>
								{#snippet widget(name, props)}
									<Slot name={`settings.widget:${name}`} props={{ ...props }} />
								{/snippet}
							</SettingsForm>
							{#if saved[plugin.id]}
								<P role="status">{m.admin_plugins_settings_saved()}</P>
							{/if}
						</section>
					{/if}
				{/each}
			</div>
		{/if}
		<!-- The admin panels of plugins (for example the calendar's shared accounts): they need JavaScript. -->
		<noscript>
			<P>{m.admin_plugins_panels_noscript()}</P>
		</noscript>
		<Slot name="settings.admin" />
	</section>
</div>
