# ADR 0071: Voting rules as a list of conditions, with weights, proxies and a quorum at the time of the vote

- Status: accepted
- Date: 2026-12-23

## Context

The vote categories of `builtin:motions` judge the votes of a motion. Until now a category held one rule: a basis (the votes cast, the members present or all members), a threshold fraction to reach or exceed, whether abstentions count as no, an optional limit on abstentions, an optional quorum as a least number of members present, and whether the majority placeholder `M` is allowed. Every person counted once, guests did not count, and the head count was the whole meeting's (everyone present at any time).

A review of the rules that clubs, housing associations, cooperatives, student bodies, councils and companies commonly use (`docs/voting-rules.md`) showed these gaps:

- the head count at the time of the vote, since members arrive and leave;
- a quorum as a fraction of the members, not only a fixed count;
- a second condition that must also hold (two thirds of the votes cast and more than half of all shares; a majority and a least number of yes votes);
- vote weights (shares, several votes per member), weighted bases and a weighted quorum;
- proxies ("votes for P-4"), often limited per holder;
- the chair's casting vote on a tie;
- a least number of yes votes;
- a quorum that is presumed until challenged: below it, a decision is still taken, with a warning.

Out of scope: elections with several candidates, blocking minorities and vetoes, rules that depend on a motion's content, and any scripting language. Nothing here is legal advice or a jurisdiction-specific rule pack.

Forces: stored categories must keep their meaning; the outcome function stays pure; the protocol text stays the single source of truth; `builtin:attendance` cannot read `builtin:motions`, because motions depends on attendance; plugins use only the public SDK.

## Decision

### Category shape (`builtin:motions`)

A category's `rule` becomes:

- `conditions`: one to five conditions, **all** of which must hold:
  - `{ kind: "share", basis, threshold, abstentions, weighted? }`: the yes votes reach (or, with `strict`, exceed) the threshold fraction of the basis, as before;
  - `{ kind: "count", min, weighted? }`: at least `min` yes votes;
  - `{ kind: "abstentions", max, of, weighted? }`: the abstentions stay within (or, with `strict`, below) the fraction `max` of the basis `of`.
- `quorum` (optional): either the category's own, `{ min?, fraction?, weighted?, presumed? }` (a least number of members present and/or a fraction of all members; with `weighted` the fraction is of the members' weight; at least one of `min` and `fraction`), or `{ meeting: true, presumed? }`, which uses the meeting type's quorum from `builtin:attendance`. Without `presumed` a vote below quorum has no outcome, as before. With `presumed` the outcome is proposed with a "below quorum" warning and is never applied automatically.
- `tie` (optional): `"declined"` (the default) or `"chair"`.

**Stored categories in the old shape are normalised when they are read:** the schema accepts `basis`/`threshold`/`abstentions`/`maxAbstention`/`quorum.min` at the top of the rule and turns them into one `share` condition, an `abstentions` condition when a limit was set, and an own quorum with `min`. The next save writes the new shape. There is no data migration, and a normalised category gives the old result for every tally.

### Weights and proxies (`builtin:people`, `builtin:attendance`)

- A vote weight is a **positive integer** from 1 to 1,000,000 (shares such as 125/1000 are entered as 125), so all arithmetic stays exact in integer fractions.
- **`builtin:people`**: a group membership gets an optional `weight`. The weight of a member is their membership weight in the meeting type's expected-members group, 1 without one.
- **`builtin:attendance`**: an `attendees` entry may carry `weight` (overrides the group weight for that protocol) and `proxyFor: [handle or id, …]`. While the holder is present, each represented member counts as present (heads and weight) for quorum and bases. A represented person counts once even when named twice or present themselves (both are lint warnings), and only members count. A per-meeting-type setting `maxProxies` limits the proxies per holder; more is a lint error. A guest may hold proxies; the guest does not count, the represented members do.
- **Per-meeting-type quorum** in attendance's settings (`quorum: { min?, num/den/strict?, weighted? }`) drives a live "quorate / not quorate" indicator in the attendance panel, which also shows heads and weight for a chosen time.
- **Exports** (additive): `countAt(protocolId, time?)` and `countNow(protocolId, time?)` give `members` (heads present, represented included), `weight`, `represented`, `guests`; `votersNow(protocolId, time?)` gives each present voter, from the current text, with the heads and the weight they cast (their own plus those of the people they represent); `expectedWeight(typeId)`; `quorumOf(typeId)`.

### Motions

- The `motion` block gains `time` (`HH:mm`, the time of the vote; "Record vote" fills in the current time), `weightedVotes` (compact weighted counts, `120/30/10`) and `casting` (`for` or `against`).
- Without `time` the whole meeting's head count is used, as before. With it, quorum and bases use the attendance at that time.
- **Tallies**: a condition without `weighted` reads the head tally (`votes`); one with `weighted` reads the weighted tally. Named votes give both: each name counts once in heads and with its weight (own plus represented) in the weighted tally; a name whose weight is not known leaves the weighted tally unknown. Compact votes give heads; `weightedVotes` gives the weighted tally. A weighted condition without a weighted tally has no outcome. `M` may stand first in either tally and is replaced by the smallest count that satisfies every condition reading that tally.
- **Casting vote**: a tie is `for = against` in the tally the first `share` condition reads. With `tie: "chair"`, `casting: against` declines, and `casting: for` lets the first share condition hold while the other conditions are still checked. Without `casting`, a tie has no outcome only when the casting vote would change it.
- **Lint** (warnings): a vote below quorum, `casting` without a tie or in a category without a casting vote, `weightedVotes` in a category without weighted conditions.
- The outcome function stays pure and is unit- and property-tested; the old categories' results are checked by a property test against the previous function.

## Consequences

- Organisations with shares, proxies or double majorities can record their rules without scripting; the rule model stays declarative and composable.
- Minor version bumps of `builtin:people`, `builtin:attendance` and `builtin:motions` (new settings, front-matter keys, block fields and exports), with updated API snapshots. In the SDK, `MotionCategoryLint` keeps `present` and `members` (derived from the conditions and the quorum) and gains the optional `castingVote` and `weighted`; `MotionLintData` gains the optional `belowQuorum` (the motion IDs whose vote the server found below quorum). Both changes are additive.
- The settings form for categories edits a list of conditions instead of one rule.
- Head counts at a time need recorded arrival and departure times; without them every attendee counts for the whole meeting.
- A later voting plugin (ballots, circulation, polls) reuses the conditions and the attendance exports instead of a rule model of its own. A rule engine open to plugins is still not offered.
