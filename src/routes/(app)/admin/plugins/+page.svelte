<!--
	The plugin admin: every bundled plugin with its status (text and colour), the reasons it cannot
	run, its warnings, suggestions and dependencies, and the changes an admin makes: enable, disable
	and, for a disabled plugin, remove its data (confirmed by typing its id). Each change applies on
	every instance; open pages pick it up on their next navigation.
-->
<script lang="ts">
	import {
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
	import { onMount } from "svelte";
	import SettingsForm from "#lib/components/settings/SettingsForm.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { SettingsIssue } from "#lib/plugin-runtime/settings-schema.ts";
	import {
		disable,
		enable,
		purge,
		saveGlobalSettings,
	} from "#lib/remote/plugins.remote.ts";
	import { PluginRef } from "#lib/remote/plugins.schema.ts";
	import type { PageProps } from "./$types";

	let { data }: PageProps = $props();

	// The settings form needs JavaScript: it stays hidden until the page has mounted in the browser, so
	// without JavaScript only the notice is shown.
	let hydrated = $state(false);
	onMount(() => {
		hydrated = true;
	});

	// The settings form's problems and saved state, per plugin, after its last save.
	let issues: Record<string, SettingsIssue[]> = $state({});
	let saved: Record<string, boolean> = $state({});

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
</script>

<div class="flex flex-col gap-2">
	<Heading level={1}>{m.admin_plugins_title()}</Heading>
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
								{@const outcome = disable.for(plugin.id).result}
								<Form form={disable.for(plugin.id)}>
									<input type="hidden" name="id" value={plugin.id} />
									<Button
										type="submit"
										aria-label={m.admin_plugins_disable_label({
											title: plugin.title,
										})}
									>
										{m.admin_plugins_disable()}
									</Button>
								</Form>
								{#if outcome}
									<P role="status">
										{m.admin_plugins_disabled({ title: plugin.title })}
									</P>
									{#if outcome.cascade.length > 0}
										<P>
											{m.admin_plugins_cascade_stop({
												names: outcome.cascade.join(", "),
											})}
										</P>
									{/if}
								{/if}
							{:else}
								{@const outcome = enable.for(plugin.id).result}
								<Form form={enable.for(plugin.id)}>
									<input type="hidden" name="id" value={plugin.id} />
									<Button
										type="submit"
										aria-label={m.admin_plugins_enable_label({
											title: plugin.title,
										})}
									>
										{m.admin_plugins_enable()}
									</Button>
								</Form>
								{#if outcome}
									<P role="status">
										{m.admin_plugins_enabled({ title: plugin.title })}
									</P>
									{#if outcome.cascade.length > 0}
										<P>
											{m.admin_plugins_cascade_start({
												names: outcome.cascade.join(", "),
											})}
										</P>
									{/if}
								{/if}
								{#if plugin.installedVersion !== undefined}
									{@const purged = purge.for(plugin.id).result}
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
										<input type="hidden" name="id" value={plugin.id} />
										<Button type="submit" color="danger">
											{m.admin_plugins_purge()}
										</Button>
									</Form>
									{#if purged}
										<P role="status">
											{m.admin_plugins_purged({ title: plugin.title })}
										</P>
									{/if}
								{/if}
							{/if}
						</TableCell>
					</TableRow>
				{/each}
			</TableBody>
		</Table>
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
					{@const settings = data.settings[plugin.id]}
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
								onsave={saveFor(plugin.id)}
							/>
							{#if saved[plugin.id]}
								<P role="status">{m.admin_plugins_settings_saved()}</P>
							{/if}
						</section>
					{/if}
				{/each}
			</div>
		{/if}
	</section>
</div>
