<!-- Test harness: the app shell with every part filled in. -->
<script lang="ts">
	import AppShell from "../../../src/lib/components/AppShell.svelte";

	const { withExtras = true }: { withExtras?: boolean } = $props();
	const nav = [
		{ label: "Dashboard", href: "#dashboard" },
		{ label: "Protocols", href: "#protocols", current: true },
		{ label: "Todos", href: "#todos" },
	];
</script>

{#snippet brand()}<a href="#home" class="font-semibold">Tingbok</a>{/snippet}
{#snippet user()}<a href="#account">Account</a>{/snippet}
{#snippet sidebarContent()}<a href="#types">Meeting types</a>{/snippet}
{#snippet footer()}<span>Version 1.0.0</span>{/snippet}

{#if withExtras}
	<AppShell
		{brand}
		{nav}
		{user}
		sidebar={{ label: "Administration", content: sidebarContent }}
		{footer}
	>
		<h1>Protocols</h1>
	</AppShell>
{:else}
	<AppShell {brand} {nav}><h1>Protocols</h1></AppShell>
{/if}
