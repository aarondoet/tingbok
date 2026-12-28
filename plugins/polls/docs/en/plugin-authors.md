---
title: Polls for plugin authors
order: 63
audience: developer
---

# Polls for plugin authors

Your plugin can react to polls. Declare `tingbok:polls` as an optional dependency. It has no exports.

## Events

| Event | When |
| --- | --- |
| `tingbok:polls/poll.started` | A poll began. |
| `tingbok:polls/poll.ended` | Nobody can answer a poll any more. `byDeadline` is false when somebody ended it. |
| `tingbok:polls/poll.decided` | A date was chosen. `protocolId` names the protocol that was planned for it, if there is one. |

All carry `pollId`. When somebody chooses a date in a poll that is still open, `poll.ended` comes as well.

```ts
ctx.hooks.after("tingbok:polls/poll.decided", async ({ protocolId }) => {
	if (protocolId !== undefined) await prepare(protocolId);
});
```

Events arrive at least once and in any order. They hold no title and no answers, because only the people of a poll may see them.

## Votes of your own

To ask people something in secret, use the votes of `tingbok:ballots`, as this plugin does. A voter there is any ID that you choose, so people outside the directory can vote as well.
