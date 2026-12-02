<!--
	Test-only: the component gallery. Renders every gallery example (`*.example.svelte`) of the SDK's
	core components and of the host's shell components. The e2e tests run axe on it in both themes
	and languages and compare screenshots of each example.
-->
<script lang="ts">
	import { A, Heading } from "@tingbok/plugin-sdk/ui";
	import type { PageProps } from "./$types";

	const { data }: PageProps = $props();

	// Test-only texts, never shown to users.
	const text = {
		title: "Component gallery",
		contents: "Contents",
		groups: {
			core: "Core components (plugin SDK)",
			shell: "Shell components (host only)",
		},
	};
	const groups = $derived([
		{ id: "core", title: text.groups.core, entries: data.core },
		{ id: "shell", title: text.groups.shell, entries: data.shell },
	]);
</script>

<svelte:head><title>{text.title}</title></svelte:head>

<main id="main" class="flex flex-col gap-3 p-2">
	<Heading level={1}>{text.title}</Heading>
	<nav aria-label={text.contents}>
		{#each groups as group (group.id)}
			<ul class="flex flex-wrap gap-x-3 text-sm">
				{#each group.entries as { name } (name)}
					<li>
						<A
							href="#example-{name}"
							class="inline-flex min-h-6 min-w-6 items-center justify-center"
						>
							{name}
						</A>
					</li>
				{/each}
			</ul>
		{/each}
	</nav>
	{#each groups as group (group.id)}
		<section aria-labelledby="group-{group.id}" class="flex flex-col gap-2">
			<Heading level={2} id="group-{group.id}">{group.title}</Heading>
			{#each group.entries as { name, component: Example } (name)}
				<section
					id="example-{name}"
					aria-labelledby="example-{name}-title"
					data-example={name}
					class="flex flex-col gap-1 rounded border border-border p-2"
				>
					<Heading level={3} id="example-{name}-title">{name}</Heading>
					<Example />
				</section>
			{/each}
		</section>
	{/each}
</main>
