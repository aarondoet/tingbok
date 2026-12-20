<!-- Test harness: the app shell with every part filled in. -->
<script lang="ts">
	import AppShell from "../../../src/lib/components/AppShell.svelte";
	import type { UserMode } from "../../../src/lib/components/shell.ts";

	const {
		withExtras = true,
		withSearch = false,
		withGroups = false,
	}: {
		withExtras?: boolean;
		withSearch?: boolean;
		withGroups?: boolean;
	} = $props();
	const nav = [
		{ label: "Dashboard", href: "#dashboard" },
		{ label: "Protocols", href: "#protocols", current: true },
		{ label: "Todos", href: "#todos" },
	];
	const more = {
		label: "More",
		items: [{ label: "Meeting types", href: "#types" }],
		current: false,
	};
	const sidebar = {
		label: "Administration",
		entries: [
			{ label: "Plugins", href: "#plugins", current: true },
			{ label: "Audit log", href: "#audit" },
		],
	};
	const groups = [
		{
			label: "Guides",
			entries: [{ label: "Webhooks", href: "#webhooks", current: false }],
		},
	];
</script>

{#snippet brand()}<a href="#home" class="font-semibold">Tingbok</a>{/snippet}
{#snippet user(mode: UserMode)}<a href="#account">Account {mode}</a>{/snippet}
{#snippet sidebarEnd()}<p>Further help</p>{/snippet}
{#snippet footer()}<span>Version 1.0.0</span>{/snippet}
{#snippet searchField()}<form role="search">
		<label>Search <input type="search" name="q" /></label>
	</form>{/snippet}

{#if withExtras}
	<AppShell
		{brand}
		{nav}
		{more}
		{user}
		sidebar={withGroups ? { ...sidebar, groups } : sidebar}
		sidebarEnd={withGroups ? sidebarEnd : undefined}
		{footer}
		search={withSearch ? searchField : undefined}
	>
		<h1>Protocols</h1>
	</AppShell>
{:else}
	<AppShell {brand} {nav}><h1>Protocols</h1></AppShell>
{/if}
