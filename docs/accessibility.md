# Accessibility checklist for the editors

Manual checks for the editors, run in addition to the automated axe checks in the component and end-to-end tests (see `.claude/rules/a11y.md`). Update this list when an editor changes.

## What is checked automatically

- **Every page** runs through `tests/e2e/sweep.test.ts` in CI: axe in light and dark, in English and German, on a desktop and on a phone, with the phone menu open as well. The pages that work without JavaScript run through it a second time without JavaScript. `tests/e2e/sweep-routes.ts` lists the pages, and `tests/tooling/sweep-routes.test.ts` fails for a page that is missing there.
- **Target sizes** are measured on the same pages: at least 24×24 CSS pixels with a mouse. With a touch screen at least 44×44, or the size the element states for touch with a `pointer-coarse:` class. Only links inside a sentence are exempt.
- **The rest needs a person.** The sections below say what to check, and the last one is the script for a screen reader with the record of the reviews.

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
- Collaboration: a collaborator's cursor is labelled with their name. The connection status and the reconnect behaviour are in the connection section below.
- Without JavaScript the page shows a notice (in `<noscript>`) that the editor needs it.
- Lint problems are read out with their level written in the message ("Error: …"); the marker's colour is never the only signal.
- The text cursor, the line markers and the completion list follow the theme: check in the dark theme that the cursor is visible.
- Folding: each foldable heading (levels 2 to 4) has a button at the start of its line, named "Collapse agenda item: …" or "Collapse subheading: …" and carrying `aria-expanded`. It is in the tab order; CodeMirror's gutter is hidden from assistive technology, so the toggle is not put there. A collapsed section shows a summary ("N subheadings hidden", "N lines hidden", the block types with their counts, and an Internal chip when it applies). Check that the summary reads as text in both panes and that the toggle keeps its name when the section changes.
- Keyboard only: Ctrl+Alt+[ collapses every section and Ctrl+Alt+] expands them (Cmd on macOS); the live region announces "All sections collapsed" or "All sections expanded". A section collapsed while the caret is inside it moves the caret to its heading.
- Undo and redo: Mod-Z and Mod-Shift-Z undo and redo this user's edits, including the visual editor's edits made in the same session; a collaborator's edits and system edits (ID assignment) are never undone. Check that the caret stays where the undone text was.

## Diagnostic actions (`src/lib/editor/diagnostics/`, in both editors)

- Each diagnostic reads message first: the level as icon and text ("Error", "Warning", "Info", "Must be fixed"), then the message. The rule ID is only under the "Details" disclosure. Check that the level is never conveyed by colour alone and that a suppressed diagnostic is dimmed and reads "Ignored" or "Ignored: <reason>".
- Every action button has an accessible name that contains the message ("Ignore this instance: Image without alt text"). Check with a screen reader that the name is read in full and that the visible text is a part of it.
- An error asks for a reason first: the field is labelled, its counter ("12 of 200 characters") is linked to it with `aria-describedby`, and the button reads "Ignore and allow publishing". Pressing the button with an empty reason moves the focus to the field and says why.
- A critical diagnostic shows "This must be fixed before publishing. It cannot be ignored.", no ignore button, "Go to text" and a link to the rule's documentation.
- Visual editor: the marker at the end of a line is a button ("Warning: … Show details and actions"; an ignored one reads "Ignored"). A click, Enter or Space opens a modal popover: the focus moves into it, Tab and Shift+Tab stay inside, Escape closes it and returns the focus to the marker. Check that the popover is announced as "Problem details".
- Source editor: the problems panel is a labelled region ("Problems") whose heading takes the focus when it opens (from the toolbar button or Ctrl+Shift+M). Escape or "Close" closes it and returns the focus to the text. Check that arrow keys do nothing special in it and that Tab visits every entry's buttons in order.
- Quick fixes come first, directly below the message, as buttons named "<fix>: <message>" ("Replace with anna: Unknown person"), in a list labelled "Quick fixes"; at most five. They are shown for every level, critical included, and for ignored diagnostics, and only to someone who may edit. Check that Tab reaches them before the ignore actions, and that after one is applied the live region says "Fixed: <fix>" (with "No problems left." when it was the last) and the focus goes to the next diagnostic. Time fixes are asked for again every minute: leave a relative date open and check that its fix shows the new time.
- After an action the live region says what happened ("Ignored: …", "Ignore removed: …", or why nothing changed), and the focus returns to the diagnostic, or to the next one, or to the panel heading or the text when none is left.
- Without permission to edit, or while the protocol is not editable, only "Go to text" and the details are shown.

## Meeting type and source editor checks (before a release)

1. Keyboard only: create a type, add two agenda items, move one, remove one, add a field with two options, and save each form. Check that focus stays where you expect after each move and removal.
2. Screen reader on the agenda and fields editors: check that each row's buttons say which item they act on, and that a move is announced.
3. Light and dark themes, and 200 % zoom: the fields and buttons stay readable.
4. Source editor: run the keyboard-only and screen-reader checks above on a protocol with two collaborators, and check the announcements when a shorthand line fails to expand.

## Visual editor (protocol text, `src/lib/editor/visual/`)

- The toolbar is a labelled ARIA toolbar with one tab stop: Tab reaches it once, the arrow keys (and Home and End) move between its buttons. Every button has its text. The Internal button is a toggle (`aria-pressed`) and is `aria-disabled`, with the reason below the toolbar, when the block is internal only because the agenda item above it is.
- Keyboard only, writing: Enter at the end of a block opens an empty line below it, and at the start of a block one above it; inside a paragraph or heading it starts a new paragraph. The empty line is only in this user's view until something is typed in it, and goes away when the cursor leaves it. Backspace at the start and Delete at the end of a paragraph or heading join it with its neighbour.
- Keyboard only, moving: the arrow keys pass from block to block over the buttons of a heading and over a collapsed section, and Ctrl+Home and Ctrl+End (Cmd with the arrow keys on macOS) go to the first and the last text. Ctrl+A selects the text without the protocol's details. Check that the cursor never ends up in a button, a chip or a label.
- Keyboard only: type in the text area and move with the arrow keys; Tab expands a shorthand line when the caret is at its end, and moves the focus anywhere else (the live region says what happened, and a failure names the reason); a slash on an empty line opens the block palette; Escape closes the Insert menu and the palette and returns the focus to the button or the text area.
- The expansion of a shorthand line is previewed as grey italic text after the cursor, at the end of the line only. The preview is hidden from assistive technology (`aria-hidden`), so the live region alone must say what Tab did. Check that the preview is absent in a read-only editor and after the line is expanded.
- The Insert menu lists the block kinds grouped by plugin. An entry that may not go inside an internal part is `aria-disabled`, and the reason is linked to it with `aria-describedby`. The reason is text, not colour.
- The Image entry opens the attachment picker: a modal dialog that holds the focus until it closes and returns it to the text area. Each image is a button named by its file name, with its access (Public or Internal) as text. The upload is a file input labelled "Upload an image" and inserts the images it stores. Escape closes the picker; the picked images are inserted after the current block.
- Agenda items have move up and move down buttons named after the item ("Move agenda item up: Budget"), disabled at the first and the last item, and a drag handle. Dragging is the mouse path only, so the handle is no tab stop and is hidden from screen readers; the buttons do the same move from the keyboard. The live region announces the new position. The focus stays on the button of the moved item, so pressing the key again moves it on; at the first and the last position it goes to the item's other button.
- Internal parts show a lock icon with the word "Internal" and a tint. A heading scope also shows its public title as a chip. The state is never the tint alone.
- Collaborators' cursors carry their name as a label, and their selections are tinted. The name is always shown, so the colour is never the only cue.
- Check in both themes: the tint and the chips keep their contrast, and the focus ring is visible on every toolbar button and menu entry.
- Without JavaScript the page shows a notice (in `<noscript>`) that the editor needs it.
- Screen readers: the text area is announced as a multi-line textbox with its name and the usage hint. Check that a heading change, an internal mark, an agenda move and an expansion are each announced once.
- Folding: the toggle of each foldable heading is a button named "Collapse agenda item: …" or "Collapse subheading: …" with `aria-expanded` and `aria-controls` pointing at the section it hides. The toggle stays in the tab order and carries the same text in the source editor, so a collapsed section is the same in both panes.
- Keyboard only: Ctrl+Alt+[ collapses every section and Ctrl+Alt+] expands them (Cmd on macOS). The Collapse all and Expand all buttons in the toolbar do the same. The live region announces each change, and the caret moves to the heading of a section that collapses around it.
- The summary of a collapsed section is read as text, not colour: the number of hidden subheadings and lines, the block types with their counts, and the Internal chip with its word.
- Check in both themes and at 200 % zoom: the toggle and the summary keep their contrast, and the focus ring is visible on the toggle and the toolbar buttons.
- Undo and redo: the Undo and Redo toolbar buttons and Mod-Z and Mod-Shift-Z undo and redo this user's edits, shared with the source editor of the same session. Check that the focus stays on the toolbar button or in the text area after each step.
- Front-matter form (the protocol's details at the top, and the fields of each block type): every field is a labelled control. A required field says "required" in its label as text, and its control is marked required. A choice is a select whose first entry means no value. A list takes comma-separated values, and its hint is linked to the input with `aria-describedby`.
- Keyboard only: Tab moves between the fields, and a value is written when its field is left (Enter in a text field writes it too). Check that the form and the text area show the same value afterwards, and that Mod-Z undoes the change.
- The form's check in both themes: the required mark is text, not colour, and the focus ring is visible on every control.

## Agenda lock (`src/lib/protocols/AgendaLockBanner.svelte`, `src/lib/editor/agenda-lock.ts`, both editors)

- The notice above the editors says since when the agenda is locked and, for a user with the override, that the headings may still change. It is a static note, read when the page loads, and its state is in words, not colour.
- While the lock holds for a user without the override, the move controls of each agenda item (the drag handle and the move up and down buttons) are disabled. A disabled control leaves the tab order, so the notice is the explanation. Check that focus does not get stuck when the item is reached by the keyboard.
- In the source editor a typed change of a heading or of the order of the items is refused, and the live region says so ("The agenda is locked: …"). Typing into the text under a heading still works. Check that the refusal is announced once per keystroke, not with each repeated refusal in a row, and that the caret stays where it was.
- A change the server refuses (a second window, or an editor that has not seen the lock yet) is shown in the connection status as "Not saved: the agenda is locked …" at once. The editors take the locked state at the same moment: the move controls are disabled and the room becomes read-only, with no reload needed. Check that the reason is announced once with the connection state, and that focus stays on a control that is still enabled (or on the status) after the refusal. A lock that starts while the page is open is not shown until the page is reloaded.
- Check in both themes and at 200 % zoom: the notice and the disabled controls keep their contrast, and the focus ring is visible on the toolbar and the items that stay enabled.

## Connection status (`src/lib/editor/connection/`)

Automated: the component tests run axe on the status in both themes; the end-to-end journey runs the page's axe check after a dropped connection and restore. The journey asserts the words of the live region, so the spoken text is tested as well as the visible one.

1. The status is a line of text above the panes. Its words say what the connection does: connecting, connected and all changes saved, saving, lost and reconnecting, changes not saved yet, read-only (with the reason), or the access that ended. The state is never the colour alone.
2. The live region (`role="status"`, polite) speaks when the connection changes ("Connected.", "Connection lost. Reconnecting…", the read-only reason). It does not speak each saved change, and it does not speak each retry.
3. While a retry waits, "Reconnect now" is a button in the tab order. It retries at once.
4. Keyboard only: Tab reaches "Reconnect now". Its focus ring is visible in both themes.
5. Read-only: the editors take no typing, the toolbar and Insert buttons are `aria-disabled` and do nothing, and the status says why. Collaborators' changes still show.
6. Leaving the page while changes are not saved asks the browser to confirm. Check this in each browser you support.
7. Screen reader: check that "Connection lost", "Connected." and the read-only reason are each announced once, and that typing while offline does not produce a new announcement for each keystroke.

## Preview pane and pane bar (`src/lib/editor/preview/`)

Automated: the component tests run axe on the pane bar and the preview in both themes, collapsed and expanded; the end-to-end journey runs the page's axe check.

1. Keyboard only: Tab reaches the layout select, View as public, Collapse all and Expand all, in that order. The select changes its layout with its arrow keys. Focus rings are visible on every control.
2. Each heading that can be collapsed is a button with `aria-expanded`. Its name says "Collapse agenda item: <title>" or "Expand subheading: <title>", and it changes when the state changes. Press Enter or Space to toggle it.
3. A collapsed section's summary is read after its heading; hidden content is not in the accessibility tree.
4. View as public: the button reports `aria-pressed` and its hint is read with it; the preview's region name changes to "Preview of the public version". The public text shows no internal text.
5. A layout that cannot be saved shows its message in the status region, and the previous layout is restored.
6. Light and dark themes, and 200 % zoom: the summary, the internal chip and the focus rings stay readable.
7. The Upcoming block (`src/plugins/builtin/calendar/BlockEvents.svelte`, shown in the preview): its region is named "Upcoming events". Capture now and Add event are buttons that Tab reaches, and Add event reports `aria-expanded`; the new event form is reached in order below it and has a heading. Results ("The events were captured", a refused calendar, a failed load) are announced in the status region or the alert. The live list and the captured list are real lists with their events as text, not colour alone.

## History (`/protocols/<slug>/history`, `src/lib/history/`)

Automated: the component tests run axe on the timeline, a version, a diff and the restore confirmation in both themes; the end-to-end journeys run the page's axe check with and without JavaScript.

1. The page has one `h1`; the timeline, the comparison form, the naming form, a shown version and a diff are each a labelled section with an `h2`. Reading, naming and comparing are plain links and forms, so they work without JavaScript.
2. A version's text and a diff are a focusable region (`role="region"`, named "Text with authorship"): Tab reaches it, and the arrow keys and Page Up and Down scroll it.
3. Authors are told apart by an underline pattern and a colour, never the colour alone; the legend above the text names each author once. Each piece has a tooltip with its author and time. Added text is an `ins` and removed text a `del`, shown with a background and a strike-through or underline: check that a screen reader announces insertions and deletions.
4. Restore asks first: the dialog names the consequence, Cancel has focus, and the confirm button says "Restore version". Escape cancels. Without JavaScript the form is sent without asking.
5. After a save or a restore the page shows a status message ("The version was restored."); check that it is announced once.
6. Light and dark themes, and 200 % zoom: the legend, the marks and the focus rings stay readable.

## Screen-reader script and sign-off

Run this script with a screen reader (NVDA or JAWS with Firefox or Chrome, VoiceOver with Safari, Orca with Firefox) before a release that changes an editor. It takes about 20 minutes. Use no mouse. Open a planned protocol that you may edit and choose the layout "All three panes".

1. **Find your way:** jump by headings and by landmarks. The title, the attendance and the attachments are reached. The layout control, the toolbar, the visual text area and the source text area are each read with a name.
2. **Visual editor, writing:** go into the visual text area. Its name and the usage hint are read. Type a line, press Enter, type a second line. The empty line and then each character are read. Move back with the arrow keys: each line is read.
3. **Insert a block:** press Enter, then `/`. The menu and its first entry are read. Choose "Agenda item" with the arrow keys and Enter. "Inserted Agenda item" is read. Type a title.
4. **Move and collapse:** make a second agenda item. Press Tab until a move button is read with the item's title, and press Enter: the new position is read once. Collapse an item with its button: "collapsed" and the summary are read.
5. **Internal part:** in an agenda item, use the toolbar button "Internal" (Shift+Tab to the toolbar, then the arrow keys). Its state is read as pressed, and the item as internal.
6. **Problems:** type `@nobody` in the text. Reach the marker at the end of the line, open it with Enter and go through the dialog with Tab. The level, the message and each button are read. Escape goes back to the marker.
7. **Source editor:** go into the source text area. On a new line, type `todo Send minutes` and press Tab: the expansion is read. Type `@` and two letters of a name: the suggestions are read while you move through them.
8. **Problems panel:** press Ctrl+Shift+M. The heading is read. Use a fix or "Go to text"; the result is read.
9. **Connection:** switch the network off and on again. "Connection lost" and "Connected" are each read once.

Nothing may be read twice, stay silent, or take the focus somewhere unexpected. File what does as an issue and link it in the record.

| Date | Version | What was checked | By | Result |
| --- | --- | --- | --- | --- |
| 2026-12-20 | Before 1.0 | Keyboard only in both editors (Chromium, light and dark): every tab stop has a name, a role and a visible focus, no trap, every announcement recorded; 200 % and 400 % zoom. Without a screen reader. | Claude (AI assistant) | Passed after fixes: Enter, joining and moving between blocks, the cursor in headings, the marker's keys, the focus after a move, button names, contrast in the dark theme, target sizes |
