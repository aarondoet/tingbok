<!--
	The right to vote of one person where another plugin decided it: a member who may not vote, or a guest who may,
	with the plugin's reason. Nothing for everybody else.
-->
<script lang="ts">
	import { m } from "./i18n.gen.js";

	const {
		vote,
		name,
	}: {
		vote: { eligible: boolean; reason?: string } | undefined;
		/** The person, where the text stands under somebody else. */
		name?: string;
	} = $props();

	const right = $derived.by(() => {
		if (name === undefined) {
			return vote?.eligible ? m.vote_given() : m.vote_none();
		}
		return vote?.eligible
			? m.vote_given_name({ name })
			: m.vote_none_name({ name });
	});
	const text = $derived(vote?.reason ? `${right} – ${vote.reason}` : right);
</script>

{#if vote}
	<p class="text-sm">{text}</p>
{/if}
