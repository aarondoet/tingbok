---
title: Cheat sheet
order: 30
audience: user
---

# Cheat sheet

Everything you can write in a protocol, on one page. The blocks and statuses come from the plugins that are enabled here. [Writing protocols](writing-protocols.md) explains how the parts work together.

## Text

| You write | You get |
| --- | --- |
| `## Budget` | An agenda item |
| `### Income` | A subheading |
| `**bold**`, `*italic*` | **bold**, *italic* |
| `- item`, `1. item` | A list |
| `> text` | A quote |
| `[text](https://example.org)` | A link |
| `![description](plan.png)` | An image attached to the protocol |
| `@anna` | A person or a group of people |
| `#finances` | A tag |
| `[[T-17]]` | A reference to a todo, a motion or a meeting |

## Todo statuses

<!-- generated:task-statuses -->

The details of a task line stand in braces at its end: `{assignees=anna,ben due=2026-12-05}`.

## Internal marks

| You write | It is internal |
| --- | --- |
| `## Salaries {internal title="Personnel"}` | The agenda item with everything in it |
| `- Call Max {internal}` | The list item and what is indented under it |
| An `internal` block | What stands in the block |

## Blocks

Every block starts with three backticks and its name and ends with three backticks.

<!-- generated:block-types -->

## Shorthand

Type a line that starts with the name of a block and press Tab at its end.

| You write | It fills |
| --- | --- |
| `@anna` | A person |
| `#finances` | A tag |
| `due:fri`, `due:+1w` | A field; a relative date becomes the real one |
| `waiting:"vendor reply"` | A field whose value has a space |
| `accepted` | The field that knows this word, such as the status |
| `5/1/2` | The votes of a motion |
| `: text` | The text of the block: everything after the colon and the space |

## Ignoring a check

`<!-- lint-ignore core/image-alt -->` at the end of a line ignores one diagnostic. [Diagnostics](diagnostics.md#the-three-forms) shows all three forms.
