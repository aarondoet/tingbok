# ADR 0095: Resolutions by circulation

- Status: accepted
- Date: 2026-12-28

## Context

`tingbok:circulation` lets a group decide without a meeting. Three plugins already hold parts of this: `tingbok:ballots` counts votes, by name or in secret, `builtin:motions` knows majorities and lists decisions, and `builtin:people` knows who belongs to a group. But every motion stood in the text of a protocol, every vote was final, and a majority was only applied to a motion in a protocol. A decision by circulation exists before any protocol mentions it, some voters have no account, and what it says is internal until minutes with it are published.

## Decision

**The plugin counts nothing itself.** It opens a ballot in the engine with the members of the group, and reads the result when the ballot closes. The engine got two additions: `changeable` votes by name (the owner wants them as a setting; a secret vote stays final, because nobody can find the earlier one), and `votesOf` for the names in a closed vote.

**The majority is a vote category of the motions plugin** (owner decision), applied by its new export `judgeVote`. "All members" are those who may vote, "members present" those who did. Minimum participation and "every vote a yes" are settings of the kind of resolution. Terms, group and time zone are copied when the vote starts, so nothing that changes later affects a running vote.

**A motion can exist without a protocol** (owner decision). `createOutside` adds one that was decided elsewhere, once for each key, and `recordOutside` names the protocol that records it. Readers see such a motion as they would one in that protocol: before a protocol records it, only the readers of the internal parts of its meeting type. The motions plugin owns the rule, so the list, the search and the API need no special case.

**The minutes hold a record block, not the motion.** It is written once into the next planned protocol and quotes the text, so that nothing in it becomes markup. The block shows only what it says itself. What makes a motion public is the compiled public text of a protocol of the meeting type the kind names. A copy in another type, or in an internal part, does not count, because its editors have no say over the resolution.

**A personal link stands for one voter in one resolution.** It holds a random token, which the database keeps sealed (to write it into a reminder) and as a hash (to find it). Only voters without an account get one, and only where the kind allows it. The record counts these votes, and readers of the internal parts see whose they were.

**Every step can be repeated.** Start, end, motion and record are each done under a lock on the row of the resolution, and each notes that it was done. Events arrive at least once and in any order, so whoever opens the page may do a step before the event does. An event may find everything done.

Alternatives that were rejected:

- *A motion block in the next protocol instead of a record*: rejected by the owner. There would be no motion until a protocol exists.
- *Counting votes in the plugin*: a second engine for secret votes.
- *A personal link for everybody*: a forwarded mail would be enough to vote for somebody who could sign in.
- *Showing comments during the vote*: rejected by the owner, because they influence others.

## Consequences

- Other plugins can record decisions that were made elsewhere, and apply the majorities to votes of their own.
- Whoever has a personal link can vote in that person's name. The form of the kind, the mail and the guide say so.
- If nobody plans a protocol of the meeting type, nothing records the resolution, and its motion stays internal.
- Editors can change or delete the record in a draft like any other text. The motion keeps the true numbers.
- Deleting a resolution by a retention rule keeps the motion and the record.
