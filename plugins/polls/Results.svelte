<!-- What a poll came to so far: how often each option was chosen, and by whom, as far as the reader may see it. -->
<script lang="ts">
	import {
		Badge,
		P,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
	} from "@tingbok/plugin-sdk/ui";
	import type { PollView } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { optionText } from "./labels.ts";
	import { best } from "./rules.ts";
	import type { Answer } from "./types.ts";

	type Props = { view: PollView; counts: NonNullable<PollView["counts"]> };
	const { view, counts }: Props = $props();

	const isDates = $derived(view.kind === "dates");
	const top = $derived(isDates ? best(counts) : []);
	const heading = $derived(isDates ? m.answers() : m.result());

	const LISTED = [
		["yes", m.people_yes],
		["maybe", m.people_maybe],
		["no", m.people_no],
	] as const;

	const shownName = ({
		name,
		viaLink,
	}: NonNullable<PollView["people"]>[number]) =>
		viaLink ? m.people_link({ name }) : name;
	const whoSaid = (option: string, answer: Answer) =>
		view
			.people!.filter(({ answers }) => answers?.[option] === answer)
			.map(shownName);
</script>

<div class="overflow-x-auto">
	<Table>
		<TableCaption class="sr-only">{heading}</TableCaption>
		<TableHead>
			<TableRow>
				<TableHeaderCell scope="col">
					{isDates ? m.column_date() : m.column_option()}
				</TableHeaderCell>
				{#if isDates}
					<TableHeaderCell scope="col">{m.answer_yes()}</TableHeaderCell>
					<TableHeaderCell scope="col">{m.answer_maybe()}</TableHeaderCell>
				{:else}
					<TableHeaderCell scope="col">{m.column_votes()}</TableHeaderCell>
				{/if}
				{#if view.people !== undefined && !view.anonymous}
					<TableHeaderCell scope="col">{m.column_people()}</TableHeaderCell>
				{/if}
			</TableRow>
		</TableHead>
		<TableBody>
			{#each view.options as option (option.id)}
				{const { yes, maybe } = $derived(counts[option.id]!)}
				<TableRow>
					<TableHeaderCell scope="row">
						<span>{optionText(option)}</span>
						{#if view.chosen === option.id}
							<Badge color="success">{m.chosen_mark()}</Badge>
						{:else if top.includes(option.id)}
							<Badge color="primary">{m.most()}</Badge>
						{/if}
					</TableHeaderCell>
					<TableCell>{yes}</TableCell>
					{#if isDates}
						<TableCell>{maybe}</TableCell>
					{/if}
					{#if view.people !== undefined && !view.anonymous}
						<TableCell>
							{#if isDates}
								{#each LISTED as [answer, text] (answer)}
									{const names = $derived(whoSaid(option.id, answer))}
									{#if names.length > 0}
										<P>
											{text({ count: names.length, names: names.join(", ") })}
										</P>
									{/if}
								{/each}
							{:else}
								{whoSaid(option.id, "yes").join(", ")}
							{/if}
						</TableCell>
					{/if}
				</TableRow>
			{/each}
		</TableBody>
	</Table>
</div>
