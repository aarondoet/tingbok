---
title: The editors
order: 40
audience: user
---

# The editors

A protocol that is not published opens in the editors. They need JavaScript; without it the page shows the text for reading.

## Visual, source and preview

There are three panes, and you choose in the **Layout** menu which ones you see. The choice is kept for your account.

- The **visual editor** shows the protocol much as readers will see it. The details and the blocks are forms, and a toolbar does the formatting.
- The **source editor** shows the text as it is stored, with completion for people, tags and blocks, and with the list of problems.
- The **preview** follows along and shows the protocol as it will appear. **View as public** shows it as a reader without internal access sees it.

The visual and the source editor work on the same text at the same time. What you change in one appears in the other at once, and you can switch whenever you like.

## Which one to use

| You want to | Take |
| --- | --- |
| Write minutes without learning Markdown | The visual editor |
| Move agenda items, mark parts as internal | The visual editor |
| Type fast, with shorthand and completion | The source editor |
| See who wrote what | The source editor, **Show authorship** |
| Use something the visual editor shows as a raw block | The source editor |

Nothing is lost when you use the visual editor: what it does not change stays exactly as it was written.

## The visual editor

- The **toolbar** has undo and redo, headings, formatting, lists, tables and links. **Insert** adds a block, and **Image…** an attached image.
- Press Enter at the end of a paragraph, a list or a block to start a new line below it. The others see the line once you type in it.
- Type `/` at the start of an empty line to choose a block without leaving the keyboard.
- Type `#` in a word to choose a tag from the tags of the protocols you may read internally, as in the source editor. Arrow keys move, Enter or Tab takes the tag, Escape closes the list.
- Move an agenda item with its arrow buttons or by dragging its handle. Everything in it moves along.
- **Internal** marks the selected part as internal, or removes the mark. Internal parts carry a lock and the word "Internal". In a list, the mark goes on the selected list items and everything below them, so one item can be internal while the rest of the list stays public.

## The source editor

- Type `@`, `#` or a block name and choose from the suggestions.
- **Problems** opens the list of everything the checks found, with fixes. See [Diagnostics](diagnostics.md).
- **Show authorship** marks each piece of text with its author.

## Collapsing sections

Agenda items and subheadings can be collapsed with the arrow next to them, so that a long protocol stays easy to survey. A collapsed section says what it hides. This is only your view: other people do not see it, and it is forgotten when you reload the page. The agenda items of a planned protocol start collapsed.

## Keyboard shortcuts

On a Mac, use Cmd instead of Ctrl.

| Keys | What they do |
| --- | --- |
| Ctrl+Z | Undo your last change |
| Ctrl+Shift+Z | Redo it |
| Tab at the end of a shorthand line | Expand the line. Elsewhere, Tab moves on to the next control |
| Ctrl+Enter at the end of a shorthand line | Expand the line (source editor) |
| Enter at the end of a block | Start a new line below it (visual editor) |
| `/` on an empty line | Choose a block (visual editor) |
| Ctrl+Home, Ctrl+End | Go to the start or the end of the text |
| Ctrl+Shift+M | Open the list of problems (source editor) |
| Ctrl+Alt+[ | Collapse all sections |
| Ctrl+Alt+] | Expand all sections |
| Escape | Close a menu or the list of problems |
