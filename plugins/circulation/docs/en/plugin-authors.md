---
title: Resolutions for plugin authors
order: 62
audience: developer
---

# Resolutions for plugin authors

Your plugin can react to resolutions by circulation. Declare `tingbok:circulation` as an optional dependency. It has no exports.

## Events

| Event | When |
| --- | --- |
| `tingbok:circulation/resolution.started` | The vote on a resolution began. |
| `tingbok:circulation/resolution.closed` | A resolution is over. |

Both carry `resolutionId`, `number` (such as `R-7`) and `typeId`. `resolution.closed` also has the `state`: `accepted`, `declined`, `invalid` or `withdrawn`.

```ts
ctx.hooks.after("tingbok:circulation/resolution.closed", async ({ number, state }) => {
	if (state === "accepted") await remember(number);
});
```

Events arrive at least once. They hold no text and no votes, because a result is internal until minutes with it are published. An accepted or declined resolution also becomes a motion: `builtin:motions` tells what a reader may see of it.

## Decisions of your own

To record decisions that your plugin takes in another way, use what this plugin uses: votes of `tingbok:ballots`, and `judgeVote`, `createOutside` and `recordOutside` of `builtin:motions`.
