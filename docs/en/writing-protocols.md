---
title: Writing protocols
order: 20
audience: user
---

# Writing protocols

A protocol is a Markdown text with a few additions: details at the top, agenda items, blocks for things Tingbok keeps track of, and marks for internal parts. You can write it as text in the source editor or with buttons and forms in the visual editor; both show the same text. This page explains the parts, and the [cheat sheet](cheat-sheet.md) lists them all on one page.

## An example

````markdown
---
type: BM
date: 2026-11-14 18:00
title: Board meeting
location: Room 2
---

## Opening

Anna opens the meeting at 18:05.

## Budget

```motion
---
status: accepted
votes: 5/1/2
tags: [finances]
---
We buy a projector for up to 500 EUR.
```

- [ ] Send the minutes to everyone {assignees=anna due=2026-11-21}
````

## Details at the top

The lines between the two `---` are the details of the protocol. The visual editor shows them as a form.

| Key | Meaning |
| --- | --- |
| `type` | The short name of the meeting type. Required. |
| `date` | The day (`2026-11-14`), or the day and the start (`2026-11-14 18:00`). Required. |
| `end` | The end: a time (`20:00`), or a day and a time. |
| `title` | A title of its own. Without one, the meeting type and the date are used. |

A meeting type can ask for more, such as a location. Plugins add keys as well, such as `attendees`. Dates are always written out in full, year first.

## Agenda items and text

- A heading with two hashes (`## Budget`) is an **agenda item**. It holds everything up to the next one.
- Headings with three or four hashes are subheadings inside an agenda item.
- Do not number agenda items; the numbers are added when the protocol is shown.
- Paragraphs, lists, tables, quotes, links and **bold** or *italic* text work as in any Markdown text.

## Blocks

A block is for something with fields of its own, such as a motion, a longer todo or the next meeting. It starts with three backticks and its name, and ends with three backticks. The fields stand between two lines of `---`, and the text follows below them, as in the example above. Which blocks there are depends on the plugins; see the [cheat sheet](cheat-sheet.md#blocks).

## Todos on one line

A task line is a todo. The character in the brackets is its status, and the braces at the end hold its other details:

```markdown
- [ ] Send the minutes {assignees=anna,ben due=2026-12-05}
- [?] Printer quote {waiting="vendor reply"}
- [x] Book the room
```

Quote a value that contains a space. The [cheat sheet](cheat-sheet.md#todo-statuses) lists the statuses. Where the protocol is read, a todo starts with its status in words.

## Names, tags and references

| You write | It means |
| --- | --- |
| `@anna` | A person or a group of people, by handle. |
| `#finances` | A tag. Inside a block it is one of the block's tags. |
| `[[T-17]]` | A reference to a todo, a motion or a meeting, without changing it. In the app, a todo or a motion becomes a link. |

## Numbers and later protocols

Todos, motions and meetings get a number when the protocol is compiled, such as `T-17`. If somebody is typing at that moment, the compile waits for a short pause, at most 15 seconds. You never type a new number yourself. To carry an item on in a later protocol, write its number again and only what has changed: `- [x] {#T-17}` marks the todo as done there, and everything else stays as it was.

## Shorthand

Shorthand turns one line into a whole block. Type the line and press Tab at its end:

```text
todo Send the minutes @anna due:fri #board
motion accepted 5/1/2 #finances: We buy a projector
```

- The first word is the name of the block. `@name`, `#tag` and `key:value` fill its fields, and everything after a colon and a space is the text.
- Dates may be relative here: `due:fri` is the next Friday, and `due:+1w` is in a week. The protocol gets the real date.
- A grey preview shows what Tab will write. If the line does not work, it stays as it is and the editor says why.
- Undo brings the line back in one step.

In the visual editor you can also type `/` on an empty line and choose a block.

## Images and attachments

Files are attached to the protocol in its **Attachments** panel. Show an attached image in the text by its name, with a description for people who cannot see it: `![Plan of the hall](hall.png)`. You can also paste or drop an image into the text. Images from other websites are not loaded.

An attachment is **public** or **internal**. An internal one can be downloaded only by readers of internal parts, and images you paste start as internal. An image in public text needs a public attachment.

## Internal parts

Mark what should stay in a smaller group as internal. There are three ways:

````markdown
## Salary review {internal title="Personnel matter"}

- Call Max about the complaint {internal title="Complaint"}

```internal
---
title: Contract negotiation
---
Any text, lists and todos.
```
````

- On a **heading**, the whole agenda item or subheading is internal, with everything below it.
- On a **list item or task line**, the item and what is indented under it is internal.
- An **internal block** makes any stretch of text internal.

The `title` is what everybody sees in its place. **A heading without `title` shows its own text to everybody**, so give it a title when the heading says too much. The visual editor has a button, **Internal**, and shows the public title.

Motions, meetings and calendar blocks cannot stand in an internal part, because they are published elsewhere. Todos can.

## Who sees what

| Access to the meeting type | Sees |
| --- | --- |
| Public | The public version. Internal parts are placeholders with their public title. |
| Internal | Everything, with the history, the authorship and the internal attachments. |
| Editorial | The same, and may edit. |

"Public" means everyone who may read the protocol. Only if the meeting type allows reading without signing in is that the whole world, and then only once the protocol is published.

Check the result with **View as public** in the editor. The placeholder does not show how long the hidden part is.

**One exception: todos.** Whoever a todo is assigned to gets its text in reminder mails and calendar events, even when it stands in an internal part and even without access to the protocol. Keep that in mind before you assign an internal todo.
