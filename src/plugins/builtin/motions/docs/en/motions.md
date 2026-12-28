---
title: Motions
order: 10
audience: user
---

# Motions

The **Motions** plugin records motions and decisions with their votes and follows them across meetings. It is enabled on the first start, like the other built-in plugins. It works on its own. With the **People** plugin, proposers are people you can pick; with **Attendance**, rules can count the members present; with **Printer**, a decision sheet can be printed.

## Writing a motion

A motion is a **motion** block: its settings at the top, its text below. `decision` is another name for the same block.

````markdown
```motion
---
proposers: [anna, ben]
votes: 5/1/2
status: accepted
---
We buy a new shed.
```
````

| Setting | Meaning |
| --- | --- |
| `status` | `accepted` or `declined`. Leave it out while the motion is undecided. |
| `rationale` | Why it was decided so, in one line of at most 500 characters, such as "Two thirds were needed.". It belongs to the status that stands beside it. |
| `votes` | For, against and abstained: `5/1/2`, or names per choice: `{for: [anna], against: [ben]}`. |
| `category` | The vote category that judges the votes. |
| `weightedVotes` | For, against and abstained by vote weight, such as shares: `120/30/10`. Only for a category that counts weights; named votes are summed by themselves. |
| `time` | When the vote was taken, as `HH:mm`. The attendance at that time counts. |
| `casting` | The chair's casting vote on a tie: `for` or `against`. Only for a category that allows it. |
| `proposers` | Who filed the motion: handles or names. |
| `tags` | Words to mark it with; `#tag` in the text does the same. |

In the editor, `motion @anna 5/1/2 accepted` writes the block for you.

A motion gets its number (`M-1`, `M-2`, …) when the protocol is saved. Repeat the number in a later protocol to carry the motion on; what you leave out is taken over from before. Write `[[M-1]]` to refer to it. Never type a number that no motion has been given yet: that is an error, which blocks publishing, and it creates no motion. Motions are always public: they cannot stand in an internal part.

Under a motion in the editor's preview, **Record vote** changes the votes, the time of the vote, the votes by weight, the casting vote, the status with its reason, and the proposers. The reason is part of the protocol: it stands wherever the motion does, also on the public page and on the decision sheet. Recording votes on the meeting's day without a time fills in the current time.

## Vote categories

An administrator defines the categories on the **Plugins** page under *Vote categories*. A category has one or more **conditions**, and a motion is carried only when all of them hold. A condition is one of:

- **a share of yes votes**: how large, and of what (the votes cast, the members present or all members), whether it must be *reached* or *exceeded* (a simple majority is more than half, so a tie is not carried), and whether abstentions count as no;
- **a least number of yes votes**, such as at least 3;
- **at most so many abstentions**, as a share of the votes cast, the members present or all members.

Each condition counts heads or **vote weights** (see Attendance: a member can hold several votes, such as shares). For example, "two thirds of the votes cast and more than half of all shares" is two conditions.

A category can also have:

- a **quorum**: none, the meeting's (the one set for the meeting type under Attendance), or its own (a least number of members present, a share of all members, or both, by heads or by weight). Without a quorum there is no outcome. A *presumed* quorum still proposes the outcome, with a warning, and never applies it by itself;
- the **chair's casting vote**, which decides an exact tie: record it as `casting` with the votes;
- whether the outcome is written into the protocol automatically.

The members present are counted at the time of the vote (`time`), or over the whole meeting when it has none. A member someone holds a proxy for counts as present, and the holder's named vote counts for them too. Guests do not vote and are not counted.

Categories saved before conditions existed keep their meaning: they read as one share condition, plus a limit on abstentions and a quorum if they had one.

The editor warns about a vote taken below the quorum, a casting vote without a tie or where the category allows none, and votes by weight where the category counts no weights.

A motion with votes and a category but no status shows the **proposed outcome**, with **Apply** to write it. A category that applies itself writes it when the protocol is saved.

Other plugins can add rules of their own. Such a plugin can give the outcome of a vote in place of the category, with a reason, which is then written as `rationale`. It can also refuse a decision: **Apply** and **Record vote** then say why, and a category that applies itself leaves the motion undecided. A status that was typed by hand is shown as a problem with the same reason, and the protocol cannot be published until the status is changed or the plugin agrees.

Each meeting type has its own settings for motions, on the meeting type's page: the **default category** for motions that name none, whether the majority placeholder is allowed, and, with People, the group whose members may propose. A category that is a meeting type's default cannot be removed.

"All members" counts the members of the meeting type's expected-members group (see Attendance).

### The majority placeholder M

When the majority is obvious, write `M` instead of the number of yes votes: `M/0/1`. It means "the required majority was reached". It is allowed only when both the category and the meeting type allow it.

## Finding motions

**Motions** in the navigation lists all motions you may see. Filter by meeting type, status (including undecided), category and proposer. A motion's page shows every protocol it appears in, with the status and votes there.

A motion belongs to the meeting type in whose protocol it first appeared, also when another type carries it on.

Another plugin can add motions that were **decided without a meeting**, for example by circulation. Such a motion has a number, a text and a result like any other, and its page gives the day of the decision. At first only those see it who may read the internal parts of the meeting type. Once the protocol that records it is published, everybody who may read that protocol sees it, and the motion's page links to it.

## Decision sheets

When a protocol is published, one decision sheet per decided motion is stored as a PDF, unless an administrator switches this off. Download it from the motion's page. With a printer set up, **Print decision sheet** under a motion prints it.
