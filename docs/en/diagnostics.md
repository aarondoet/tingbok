---
title: Diagnostics and ignoring them
order: 50
audience: user
---

# Diagnostics and ignoring them

While you write, Tingbok checks the protocol and reports what it finds as diagnostics: a missing date, an unknown flag, a name nobody knows, a relative reminder that counts from the moment the protocol became a draft. Each diagnostic has a level, a rule and a place in the text. The editors show them as markers in the visual editor and in the problems panel of the source editor, and the publish dialog lists the ones that block publishing.

## Levels

| Level | Blocks publishing | Can be ignored |
| --- | --- | --- |
| Information | no | yes |
| Warning | no | yes |
| Error | yes, unless it is ignored | yes, with a reason |
| Critical | yes | no |

A critical problem (shown as "Must be fixed") must be fixed in the text. Every other level can be ignored when the text is right and the check is not: see [Ignoring a diagnostic](#ignoring-a-diagnostic) below.

## Quick fixes

Many diagnostics offer quick fixes. Open the diagnostic (the marker in the visual editor, an entry of the problems panel or the publish dialog) and choose one of the fixes listed first. A fix changes only the text it refers to, is one step for undo, and tells you what it did ("Fixed: …"). Tingbok checks again before it applies a fix: when the problem has already changed, nothing is written and the menu says so. Time-based fixes, such as turning a relative date into a fixed one, are offered with the time of your click and are checked again every minute.

Quick fixes are offered only to people who may edit the protocol. The rules and their fixes are:

- **Unknown flag** (`core/unknown-flag`): replaces the flag with a close known one, such as `internal` for `intrnal`.
- **Unknown key** (`core/unknown-key`): renames a front-matter key to a close known key, in the protocol or in a block.
- **Unknown block** (`core/unknown-block`): replaces the name of a code block with a close block type.
- **Image attachment** (`core/image-attachment`): replaces an unknown image name with a close public attachment of the protocol.
- **Date** (`core/schema-invalid`): turns a relative date into the fixed date it stands for at the moment of the click, and a time of day into a date and time, or the other way round, where the field allows it.
- **Relative reminder** (`core/reminder-relative`): turns a relative reminder into a fixed date and time. The time is counted from the moment the protocol became a draft, or from now while it has no draft yet.
- **Nesting** (`core/nesting`): moves a block or a task line out of the block that does not allow it, to just after that block or, for a task line in a list, after the whole list. A move is offered for lower headings only where the new place is clear; none is offered for an agenda item (a level-2 heading).
- **Unknown status** (`core/unknown-status`): writes one of the registered statuses in place of an unknown checkbox character.
- **Unresolved mention** (`core/unresolved-mention`): replaces a name with a close handle from the people directory. Archived people are not offered.
- **Unknown category** (`core/unknown-category`): replaces a category with one the meeting type defines.
- **Unknown proposer** (`core/unknown-proposer`): replaces a proposer with a person who matches, attendees first.

Other rules show what is wrong and do not offer a fix, because the right text depends on the people or facts involved.

## Ignoring a diagnostic

Sometimes a diagnostic is right to be there and you still want the protocol to publish, or you know the check does not apply. Every level except critical can be ignored. The editors offer these actions in the menu of a diagnostic:

- **Ignore this instance** writes the ignore next to the text it refers to, as an instance comment (see below).
- **Ignore in this agenda item** applies to the whole agenda item (an H2 heading and everything under it up to the next H2) or to a list item and its children.
- **Ignore in this block** applies to a custom block, in its front matter. It is the only action that reaches text inside a block whose body is raw (such as code).
- **Remove ignore** takes an ignore away again. Each action is one step for undo.

An error can be ignored only with a reason. Its button then reads "Ignore and allow publishing" in the publish dialog. A reason is public text: everyone who can read the protocol can read it, unless it sits inside an internal part, which only people with internal access can read. A critical problem cannot be ignored at all.

Ignores are part of the text, so they are as visible and as durable as the protocol itself. Anyone who may edit the protocol can add or remove one, and it takes effect at once. Use them to record a decision, not to hide a problem from your colleagues.

### The three forms

Tingbok writes an ignore in one of three forms. The editors choose the form for you; you can also write one by hand.

**1. An instance comment** at the end of the line where the diagnostic starts:

```md
The board visited the new office. ![](office.jpg) <!-- lint-ignore core/image-alt -->
- [ ] Call Maxi about the hall {#T-31} <!-- lint-ignore core/unresolved-mention reason="external contact, no handle yet" -->
```

Several rule IDs are separated by commas without spaces. The reason is optional for a warning and information, and required for an error. In YAML front matter the same comment is written after `#`, at the end of the line: `date: 2026-11-14   # lint-ignore core/unknown-key reason="..."`.

**2. A scope attribute** on a heading, a list item or a task line:

```md
## Guest round {lint-ignore=core/unresolved-mention,core/proposer-absent reason="guests have no handles"}

- Photos from the summer party {lint-ignore=core/image-alt}
```

A heading covers everything up to the next heading of the same or a higher level. A list item or task line covers itself and its children.

**3. A front-matter key of a block**, for diagnostics inside a block whose body is raw text, where comments are not read:

````md
```flowchart
---
lint-ignore:
  - rule: acme:flowchart/unreachable-node
    reason: drawn on purpose for the old process
---
start -> draft
orphan
```
````

The key covers the whole block.

### Why there are no other forms

Tingbok has no "ignore the next line" comment and no "start ignoring here … stop ignoring here" region. A comment line between two list items can end the list or attach to the wrong item, so inserting one could change the structure of the document. A region is bounded by two separate lines that edits, reordering of the agenda or copy and paste can separate: a lost end marker would silently cover the rest of the protocol. Each form above is tied to exactly one line, list item or block, so it always means what it says.

### Ignores are not a security mechanism

An ignore only hides a warning. It is text in the protocol, not a permission: it does not hide content from anyone, and it does not stop anyone from reading the protocol. Reasons are public text, except inside internal parts. If a rule is wrong for your meeting type, ask an administrator to change the meeting type rather than ignoring the rule everywhere.

Where a diagnostic is listed in the API, it carries whether an ignore applies and its reason. See the API documentation for the diagnostics endpoint.

## Rules

Each core rule is listed below with its level, where it applies, its message and whether it offers quick fixes. Plugins add their own rules; those of the plugins enabled here follow after the core rules.

<!-- rules:begin (generated by npm run docs:rules; do not edit) -->

Each core rule has a heading with its ID. The help link of a diagnostic opens the heading of its rule.

### core/schema-invalid

- **Level:** Error; blocks publishing unless it is ignored with a reason.
- **Applies to:** one agenda block.
- **Message:** The front matter or the attributes do not match the schema of the block type.
- **Quick fix:** yes, see the quick fixes above.

### core/date-missing

- **Level:** Critical; always blocks publishing and cannot be ignored.
- **Applies to:** one agenda block.
- **Message:** The protocol has no date.
- **Quick fix:** no.

### core/date-ambiguous

- **Level:** Critical; always blocks publishing and cannot be ignored.
- **Applies to:** one agenda block.
- **Message:** Another protocol of this type has the same date and time, so their order is unclear.
- **Quick fix:** no.

### core/duplicate-id

- **Level:** Critical; always blocks publishing and cannot be ignored.
- **Applies to:** the whole protocol.
- **Message:** This ID is used more than once in this protocol.
- **Quick fix:** no.

### core/body-not-allowed

- **Level:** Error; blocks publishing unless it is ignored with a reason.
- **Applies to:** one agenda block.
- **Message:** This block type does not take a body.
- **Quick fix:** no.

### core/lint-crashed

- **Level:** Critical; always blocks publishing and cannot be ignored.
- **Applies to:** one agenda block.
- **Message:** The lint check `{$check}` of the plugin `{$plugin}` failed while checking this text, so its results are missing.
- **Quick fix:** no.

### core/unknown-block

- **Level:** Critical; always blocks publishing and cannot be ignored.
- **Applies to:** one agenda block.
- **Message:** The block type `{$lang}` is not known. Its content is kept as code and blocks publishing.
- **Quick fix:** yes, see the quick fixes above.

### core/nesting

- **Level:** Critical; always blocks publishing and cannot be ignored.
- **Applies to:** one agenda block.
- **Message:** `{$inner}` may not be inside `{$outer}`.
- **Quick fix:** yes, see the quick fixes above.

### core/external-image

- **Level:** Critical; always blocks publishing and cannot be ignored.
- **Applies to:** the whole protocol.
- **Message:** This image is not an attachment of this protocol. Attach the file to the protocol instead.
- **Quick fix:** no.

### core/image-attachment

- **Level:** Critical; always blocks publishing and cannot be ignored.
- **Applies to:** the whole protocol.
- **Message:** This image does not refer to a usable attachment of this protocol.
- **Quick fix:** yes, see the quick fixes above.

### core/image-alt

- **Level:** Warning; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** This image has no alternative text.
- **Quick fix:** no.

### core/unknown-id

- **Level:** Error; blocks publishing unless it is ignored with a reason.
- **Applies to:** the whole protocol.
- **Message:** This ID has no earlier occurrence. It may have been copied from elsewhere.
- **Quick fix:** no.

### core/unresolved-mention

- **Level:** Warning; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** No provider knows this name.
- **Quick fix:** yes, see the quick fixes above.

### core/ambiguous-mention

- **Level:** Warning; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** Two providers of the same priority claim this name.
- **Quick fix:** no.

### core/archived-reference

- **Level:** Information; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** This refers to an archived person or people group.
- **Quick fix:** no.

### core/assignees-without-people

- **Level:** Warning; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** Assignees need the people plugin, which is disabled. The value is kept.
- **Quick fix:** no.

### core/vote-unknown-name

- **Level:** Warning; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** This name is not in the attendee list.
- **Quick fix:** yes, see the quick fixes above.

### core/guest-vote

- **Level:** Information; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** Guests do not vote, so this vote does not count.
- **Quick fix:** no.

### core/majority-placeholder-not-allowed

- **Level:** Error; blocks publishing unless it is ignored with a reason.
- **Applies to:** one agenda block.
- **Message:** The majority placeholder M is not allowed here.
- **Quick fix:** no.

### core/majority-not-evaluable

- **Level:** Warning; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** The majority placeholder M cannot be evaluated.
- **Quick fix:** no.

### core/unknown-category

- **Level:** Warning; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** This category is not defined.
- **Quick fix:** yes, see the quick fixes above.

### core/unknown-proposer

- **Level:** Warning; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** No person matches this proposer, or more than one does.
- **Quick fix:** yes, see the quick fixes above.

### core/proposer-absent

- **Level:** Information; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** This proposer is not in the attendee list. The motion may still have been filed in writing.
- **Quick fix:** no.

### core/reminder-relative

- **Level:** Information; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** A relative reminder counts from the moment the protocol becomes a draft, not from now.
- **Quick fix:** yes, see the quick fixes above.

### core/reminder-in-past

- **Level:** Warning; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** This reminder lies in the past and will be skipped.
- **Quick fix:** no.

### core/unknown-key

- **Level:** Warning; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** Nothing uses the front matter key `{$key}`.
- **Quick fix:** yes, see the quick fixes above.

### core/internal-title

- **Level:** Information; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** This internal part has no public title.
- **Quick fix:** no.

### core/redundant-internal

- **Level:** Information; does not block publishing.
- **Applies to:** the whole protocol.
- **Message:** This internal marker is redundant inside an internal part.
- **Quick fix:** no.

### core/unknown-flag

- **Level:** Warning; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** The flag `{$flag}` is not known. It may be a typo for internal.
- **Quick fix:** yes, see the quick fixes above.

### core/unknown-status

- **Level:** Warning; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** The checkbox character `{$char}` is not known. The status attribute is used instead.
- **Quick fix:** yes, see the quick fixes above.

### core/malformed-attributes

- **Level:** Warning; does not block publishing.
- **Applies to:** one agenda block.
- **Message:** This attribute block is malformed, so the line keeps its text as it is.
- **Quick fix:** no.

### core/status-reopened

- **Level:** Information; does not block publishing.
- **Applies to:** the whole protocol.
- **Message:** This status goes back to an earlier state, so the item is reopened.
- **Quick fix:** no.

### core/id-body-changed

- **Level:** Information; does not block publishing.
- **Applies to:** the whole protocol.
- **Message:** This ID is used with a very different text. It may be a copy of another item.
- **Quick fix:** no.

### core/malformed-suppression

- **Level:** Warning; does not block publishing.
- **Applies to:** the whole protocol.
- **Message:** This suppression cannot be read, so it has no effect.
- **Quick fix:** no.

### core/unknown-rule-id

- **Level:** Warning; does not block publishing.
- **Applies to:** the whole protocol.
- **Message:** The suppression names the rule `{$ruleId}`, which does not exist.
- **Quick fix:** no.

### core/unsuppressible

- **Level:** Warning; does not block publishing.
- **Applies to:** the whole protocol.
- **Message:** This suppression names a critical rule, which cannot be ignored.
- **Quick fix:** no.

### core/unused-suppression

- **Level:** Information; does not block publishing.
- **Applies to:** the whole protocol.
- **Message:** This suppression matches no diagnostic.
- **Quick fix:** no.

<!-- rules:end -->

## Rules of the plugins

<!-- generated:plugin-rules -->
