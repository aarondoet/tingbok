<!-- What became of each protocol, while an import runs and afterwards. -->
<script lang="ts">
	import { A, Badge, Button, Heading, Li, P, Ul } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";
	import { outcomeText, skippedText } from "./labels.ts";
	import type { Outcome } from "./run.ts";
	import type { SourcePerson } from "./source.ts";

	type Props = {
		outcomes: readonly Outcome[];
		people: ReadonlyMap<string, SourcePerson>;
		running: boolean;
		onretry: () => unknown;
		onmore: () => unknown;
	};
	const { outcomes, people, running, onretry, onmore }: Props = $props();

	const count = (state: Outcome["state"]) =>
		outcomes.filter((outcome) => outcome.state === state).length;
	const colors = {
		waiting: "neutral",
		done: "success",
		failed: "danger",
	} as const;

	// The button that started the import is gone.
	let title: HTMLElement;
	onMount(() => title.focus());
</script>

<section class="space-y-2">
	<div bind:this={title} tabindex="-1" class="outline-none">
		<Heading level={2}>{m.result()}</Heading>
	</div>
	<P role="status">
		{(running ? m.running : m.finished)({
			done: count("done"),
			count: outcomes.length,
		})}
	</P>
	<Ul>
		{#each outcomes as { key, name, path, state, reason, leftOut, skipped } (key)}
			<Li>
				{#if path}<A standalone href={path}>{name}</A>{:else}{name}{/if}
				<Badge color={colors[state]}>{outcomeText(state)}</Badge>
				{#if reason}<P>{reason}</P>{/if}
				{#if leftOut.length > 0}
					<P>
						{m.left_out({
							people: leftOut.map((id) => people.get(id)?.name ?? id),
						})}
					</P>
				{/if}
				{#each skipped as { name, reason } (name)}
					<P>{skippedText(reason, name)}</P>
				{/each}
			</Li>
		{/each}
	</Ul>
	{#if !running}
		<div class="flex flex-wrap gap-2">
			{#if count("done") < outcomes.length}
				<Button onclick={onretry}>{m.try_again()}</Button>
			{/if}
			<Button color="secondary" onclick={onmore}>{m.more()}</Button>
		</div>
	{/if}
</section>
