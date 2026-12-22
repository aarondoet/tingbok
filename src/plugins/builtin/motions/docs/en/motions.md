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
| `votes` | For, against and abstained: `5/1/2`, or names per choice: `{for: [anna], against: [ben]}`. |
| `category` | The vote category that judges the votes. |
| `proposers` | Who filed the motion: handles or names. |
| `tags` | Words to mark it with; `#tag` in the text does the same. |

In the editor, `motion @anna 5/1/2 accepted` writes the block for you.

A motion gets its number (`M-1`, `M-2`, …) when the protocol is saved. Repeat the number in a later protocol to carry the motion on; what you leave out is taken over from before. Write `[[M-1]]` to refer to it. Never type a number that no motion has been given yet: that is an error, which blocks publishing, and it creates no motion. Motions are always public: they cannot stand in an internal part.

Under a motion in the editor's preview, **Record vote** changes the votes, the status and the proposers.

## Vote categories

An administrator defines the categories on the **Plugins** page under *Vote categories*. A category says:

- how large the share of yes votes must be, and of what: the votes cast, the members present or all members,
- whether the share must be *reached* or *exceeded* (a simple majority is more than half, so a tie is not carried),
- whether abstentions count as no,
- optionally how many abstentions are allowed at most, and how many members must be present,
- whether the outcome is written into the protocol automatically.

Guests do not vote and are not counted.

A motion with votes and a category but no status shows the **proposed outcome**, with **Apply** to write it. A category that applies itself writes it when the protocol is saved.

Each meeting type has its own settings for motions, on the meeting type's page: the **default category** for motions that name none, whether the majority placeholder is allowed, and, with People, the group whose members may propose. A category that is a meeting type's default cannot be removed.

"All members" counts the members of the meeting type's expected-members group (see Attendance).

### The majority placeholder M

When the majority is obvious, write `M` instead of the number of yes votes: `M/0/1`. It means "the required majority was reached". It is allowed only when both the category and the meeting type allow it.

## Finding motions

**Motions** in the navigation lists all motions you may see. Filter by meeting type, status (including undecided), category and proposer. A motion's page shows every protocol it appears in, with the status and votes there.

A motion belongs to the meeting type in whose protocol it first appeared, also when another type carries it on.

## Decision sheets

When a protocol is published, one decision sheet per decided motion is stored as a PDF, unless an administrator switches this off. Download it from the motion's page. With a printer set up, **Print decision sheet** under a motion prints it.
