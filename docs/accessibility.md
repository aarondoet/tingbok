# Accessibility checklist for the editors

Manual checks for the editors, run in addition to the automated axe checks in the component and end-to-end tests (see `.claude/rules/a11y.md`). Update this list when an editor changes.

## Meeting type settings (`/meeting-types/[id]`)

- One `h1` (the type's name); `h2` sections for the settings, the access lists and the deletion.
- Without JavaScript the settings form, the access lists and the deletion work as plain forms. A notice explains that adding and removing agenda items, fields and options needs JavaScript.
- Every field has a visible label, and required fields say so in the label. A problem is shown next to its field; for the access lists it is shown once above the lists.
- The search-engine choice says what "like the instance" currently means.
- Deleting asks for the type's name first (the confirmation dialog).

## Agenda editor

- Items are named in order (`Title`, `Text (optional)` in each row).
- Every item has its own move-up, move-down and remove buttons, labelled with the item's position. Moving the first item up and the last item down is disabled. There is no drag and drop.
- The empty state says that there are no items.

## Fields editor

- Each field has a key, a kind (a select), a required checkbox and a label in every available language. The label names the language in its own words, for example "Label in Deutsch (German)".
- The options of a choice field appear when its kind is "Choice from a list", and only then. Each option has a value and a label in every language.
- Fields and options have their own add, move and remove buttons, labelled with their positions.

## Access lists

- Each level is a combobox with suggestions from the groups that sign-ins have sent. A typed group that is not a suggestion is added with its "Add" entry, or with Enter when no suggestion is active.
- The chosen groups and the status of the list are announced through the combobox's status region.
- A group that no sign-in has sent yet is named in a text notice above the lists.

## Source editor (protocol text, `src/lib/editor/source/`)

- The toolbar is a labelled group with two buttons, both with text: the authorship toggle (`aria-pressed` says whether the marks are shown; it is not shown without a loader) and the problems button, whose text carries the count.
- The usage hint is linked to the editor with `aria-describedby` and says that Tab expands a shorthand line.
- Authorship is never colour alone: each author has a legend entry with a name, and the marks carry a text decoration and a border.
- Expanding a shorthand line and a failed expansion are announced through the live region (`role="status"`, polite). Check that the message names the line that failed.
- Keyboard only: type text, move the cursor with the arrow keys, expand a shorthand line with Tab, open completions while typing and choose one with the arrow keys and Enter (Escape closes it), open the problems panel from the toolbar and move through its entries, and reach the toolbar buttons with Tab. The focus ring is visible in both themes.
- Collaboration: a collaborator's cursor is labelled with their name. The editor does not show the connection status yet; the status region and reconnect behaviour are P5-10, so do not sign off that item here.
- Without JavaScript the page shows a notice (in `<noscript>`) that the editor needs it.
- Lint problems are read out with their level written in the message ("Error: …"); the marker's colour is never the only signal.

## Manual checks (before a release)

1. Keyboard only: create a type, add two agenda items, move one, remove one, add a field with two options, and save each form. Check that focus stays where you expect after each move and removal.
2. Screen reader on the agenda and fields editors: check that each row's buttons say which item they act on, and that a move is announced.
3. Light and dark themes, and 200 % zoom: the fields and buttons stay readable.
4. Source editor: run the keyboard-only and screen-reader checks above on a protocol with two collaborators, and check the announcements when a shorthand line fails to expand.
