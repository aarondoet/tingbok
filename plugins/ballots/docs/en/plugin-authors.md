---
title: Votes for plugin authors
order: 60
audience: developer
---

# Votes for plugin authors

Your plugin can hold votes of its own, by name or in secret, on anything it likes: a poll, a resolution by circulation, an election. This plugin keeps the voters, the votes and the secret; yours decides what the vote is about, who may vote and what the result means. Declare `tingbok:ballots` as a dependency.

The exports need the system level, because this plugin cannot know who may do what in yours. Check that first, then call them inside `ctx.asSystem`.

## Opening a vote

```ts
const ballots = ctx.plugins.get("tingbok:ballots");
const opened = await ctx.asSystem(() =>
	ballots?.open({
		ref: `poll/${poll.id}`,
		question: poll.question,
		options: [
			{ id: "mon", label: "Monday" },
			{ id: "tue", label: "Tuesday" },
		],
		mode: "secret",
		voters: [{ personId, heads: 1, weight: 1, represented: [] }],
		closesAt,
	}),
);
```

- `ref` is your own name for the subject. Each subject has at most one open vote; opening a second one gives `undefined`. Other plugins may use the same names without getting in your way.
- `options` are 2 to 100, each with an id and a label. An id has letters, digits, `-` and `_`, at most 64, and begins with a letter or digit. The label is shown as you give it, in one language. Without `options` people vote for, against or abstain, in their own language.
- Everybody chooses one option for each of their `heads`. Somebody who votes for two others as well has three.
- `mode` is `named` or `secret`. The weights are added up only in a named vote: in a secret one, a weight that only one person has would name them.
- With `changeable: true` voters may change their vote until the vote is over. This works by name only: in a secret vote nobody can find the earlier vote, so `open` throws.
- With `closesAt` the vote closes by itself.

Nothing is decided for you: which option wins, and what a tie means, is up to your plugin. The rules of the vote categories apply only to motions in a protocol.

## Letting people vote

Find out in an action of yours which person is asking, never take it from the input, and give the page what `forVoter` returns. It is `undefined` for everybody who may not vote, and once the vote is over.

```ts
const person = await ctx.plugins.get("builtin:people")?.personOfUser(actor.id);
const own = await ctx.asSystem(() => ballots.forVoter({ ballotId, personId: person.personId }));
```

`VoteBox` shows it, asks before each vote and explains what went wrong:

```svelte
<script lang="ts">
	import { usePlugin, usePluginActions } from "@tingbok/plugin-sdk/client";

	const { own, title } = $props();
	const actions = usePluginActions("acme:polls");
	const VoteBox = usePlugin("tingbok:ballots")?.VoteBox;
</script>

{#if VoteBox && own}
	<VoteBox
		ballot={own}
		subject={title}
		vote={(option) => actions.vote({ ballot: own.ballotId, option })}
		collect={(blinded) => actions.papers({ ballot: own.ballotId, blinded })}
	/>
{/if}
```

- Your action behind `vote` calls `vote`, for a named vote. The first vote counts and is final, unless the vote is `changeable`: then the last one counts, and `forVoter` gives the current one as `choice`.
- Your action behind `collect` calls `issue`, for a secret vote. It signs ballot papers without seeing them.
- The votes of a secret vote do not go through your plugin: the box sends them itself, without the session. Do not try to record them, and do not log or count the calls of `collect` with a time. That could show who voted when.
- Call `forgetPapers(ballotId)` in the browser when a secret vote is over.

`VoteBox` needs JavaScript, and a secret vote needs HTTPS.

## Reading the result

- `get(ballotId)` tells the state, the turnout and, once the vote is closed, the `result`: `counts` with the heads for each option id, and in a named vote also `weights`. Nobody gets an interim result.
- `votesOf(ballotId)` tells who chose what in a closed vote by name. Your plugin decides who may see that.
- `find(ref)` lists all votes of your plugin on a subject, the newest first.
- `close(ballotId)` and `cancel(ballotId)` end a vote. Cancelling deletes its votes.
- The events `tingbok:ballots/ballot.opened`, `ballot.closed` and `ballot.cancelled` carry `plugin` and `ref`. Votes on motions carry `protocolId` and `motionId` instead.

Votes by name are kept and appear in the export of a person, with the label of the option. Of a secret vote only the numbers stay.
