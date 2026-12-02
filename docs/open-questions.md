# Open questions

Decisions that are still open. Each one is asked when the first task that depends on it is reached, with the recommendation below as the proposed answer, and never decided silently. Once answered, it moves to `docs/decisions.md` (and an ADR when it is architectural), and is removed from this file.

## Q6: public URL scheme for published protocols

- **Blocks:** public pages (P7-5) and everything that links to them (sitemap, sharing metadata).
- **Context:** published protocols of meeting types that allow anonymous reading are public web pages. Their URLs are shared and indexed, so they must be stable, readable and unique. Meeting types have a short name (unique, case-insensitive); protocols have a date and a title.
- **Options:**
  1. `/p/<type short name>/<slug>`, the slug derived from date and title at publishing and kept stable afterwards.
  2. `/p/<protocol id>`, stable but unreadable.
  3. `/<type short name>/<year>/<slug>`, readable but deeper and harder to keep unique.
- **Recommendation:** option 1. Readable, short, unique per type, and stable because the slug is fixed when the protocol is published.

## Q8: audit log retention

- **Blocks:** the audit log (P2-6).
- **Context:** the audit log records security-relevant actions (sign-ins, permission changes, publishing, deletions, plugin changes). It grows without bound. Some organisations must keep records, others must delete personal data after a period.
- **Options:**
  1. Keep entries indefinitely; admins can purge entries older than a chosen age (an audited purge with its own database role).
  2. A fixed retention period with automatic deletion.
  3. A configurable retention period with automatic deletion, off by default.
- **Recommendation:** option 1. Nothing is lost unless an admin decides so; the purge is itself audited.

## Q12: calendar providers beyond CalDAV

- **Blocks:** the calendar plugin (P8-2 to P8-4).
- **Context:** the calendar plugin pulls events (for the "Upcoming" block) and pushes the app's events (meetings, todo deadlines). CalDAV covers Nextcloud, Radicale, iCloud, Fastmail and many others. Google Calendar and Microsoft 365 need their own APIs, OAuth app registrations and review processes.
- **Options:**
  1. CalDAV only (plus the read-only `webcal://` feed, which every calendar app can subscribe to).
  2. CalDAV plus Google Calendar API.
  3. CalDAV plus Google and Microsoft Graph.
- **Recommendation:** option 1. The feed already reaches Google and Microsoft calendars read-only, and native APIs can come later as separate plugins.

## Q13: a CUPS `lp` backend for printing

- **Blocks:** the printer plugin (P8-7).
- **Context:** server-side printing submits jobs to printers over IPP with a small in-repo IPP encoder (already decided, see `docs/decisions.md`). Some setups have printers configured only in a local CUPS server, which could be used through the `lp` command instead.
- **Options:**
  1. IPP only. CUPS servers are reachable over IPP too (`ipp://cups-host:631/printers/<name>`).
  2. IPP plus an `lp` backend, which needs the CUPS client in the image and a CUPS configuration on every instance.
- **Recommendation:** option 1. It keeps the image and the instances free of local printer state.

## Q14: agenda-lock strictness in v1

- **Blocks:** the agenda lock (P9-3).
- **Context:** some time before a meeting, the agenda (the `##` headings and their order) is locked: users without the override permission can no longer change its structure, while the content under the headings stays editable. Enforcing this inside live collaborative editing means rejecting or reverting structural edits in the collaboration server.
- **Options:**
  1. A soft lock first (the editors prevent structural changes and show the lock; the server flags violations), then server-side enforcement in the same phase.
  2. Server-side enforcement from the start.
  3. A soft lock only.
- **Recommendation:** option 1. The soft lock gives users the behaviour early; enforcement follows before the phase ends.

## Q18: the "Upcoming" block at publishing

- **Blocks:** the calendar plugin's pull and "Upcoming" block (P8-4).
- **Context:** an "Upcoming" agenda item can list upcoming events from connected calendars. A published protocol is a fixed record; live calendar data would change it after the fact.
- **Options:**
  1. Capture the events into the document at publishing (a system edit), so the published protocol shows what was upcoming at that time.
  2. Always show live calendar data, also in published protocols.
- **Recommendation:** option 1. A published record must not change.

## Q19: calendar-side changes to events the app pushed

- **Blocks:** the calendar plugin's push (P8-2).
- **Context:** the app pushes its events (meetings, deadlines) to CalDAV calendars and keeps them updated. People may edit those events in their calendar app. Calendar changes are never written back into protocols or todos.
- **Options:**
  1. Overwrite the calendar-side change at the next app-side change, and flag the event in the app's UI meanwhile.
  2. Leave calendar-side changes alone and only flag them; the app stops updating that event.
- **Recommendation:** option 1. The app stays the source of truth, and the flag tells users their change will not last.

## Q20: people and people-group handles

- **Blocks:** the people plugin (P8-0).
- **Context:** people and people groups are mentioned in documents by handle (`@jane`, `@executive`), and documents store the handle as text. Renaming a handle would break every existing mention unless old handles redirect.
- **Options:**
  1. Handles are immutable once created; to change one, archive the person or group and create a new one.
  2. Handles can be renamed; old handles become aliases that keep resolving.
- **Recommendation:** option 1. Simple and unambiguous; aliases can be added later if needed.

## Q21: forgetting a person and published protocols

- **Blocks:** the people plugin (P8-0).
- **Context:** data protection may require "forgetting" a person. Their name may appear in already published protocols, which are historical records.
- **Options:**
  1. Anonymise the person in the registry only; the text of published protocols stays as it is.
  2. Also redact the name in published protocols (a system edit to frozen documents and re-rendered exports).
- **Recommendation:** option 1. Published minutes remain the record; the registry no longer links to or describes the person.

## Q22: members of people groups

- **Blocks:** the people plugin (P8-0).
- **Context:** people groups ("executive", "treasurer") are used for mentions, todo targets and attendance. SSO groups already exist for permissions.
- **Options:**
  1. Members are persons only. People groups grant no permissions and are not mirrored from SSO.
  2. People groups can also contain SSO groups, mirrored periodically or resolved live.
- **Recommendation:** option 1 in v1. It keeps permissions and the people registry separate.

## Q23: the majority placeholder `M` in motion votes

- **Blocks:** the motions plugin (P8-6).
- **Context:** a vote result may be recorded as "majority" (`M`) instead of exact counts, which some bodies allow and others do not.
- **Options:**
  1. Allowed per meeting type.
  2. Allowed per motion category.
  3. Both, each off by default; `M` is allowed only if the type and the category both allow it.
- **Recommendation:** option 3.

## Q24: the owning meeting type of todos and motions

- **Blocks:** the todos and motions plugins (P8-5, P8-6).
- **Context:** a todo or motion first appears in one protocol and may appear again in later protocols, possibly of other meeting types. Lists and permissions are filtered by meeting type.
- **Options:**
  1. Derived from the first occurrence and fixed; later protocols are appearances.
  2. An explicit field that can move an item to another meeting type (working group).
- **Recommendation:** option 1.

## Q25: todo reminders after creation

- **Blocks:** the todos plugin (P8-5).
- **Context:** open todos can be reminded a number of days after they were created. "Created" can mean the date of the protocol in which the todo first appeared, or the moment it was first indexed.
- **Options:**
  1. The protocol date of the first occurrence; default reminders after `[7]` days.
  2. The first-indexed instant; default `[7]`.
  3. Either, with reminders off by default.
- **Recommendation:** option 1.

## Q26: the one-off todo reminder `remind`

- **Blocks:** the todos plugin (P8-5).
- **Context:** a todo can carry a one-off reminder, written as an absolute time or a relative offset. Documents normally store absolute values only.
- **Options:**
  1. A relative offset stays in the document and is resolved from the instant the protocol first becomes a draft (a deliberate exception to "absolute values on disk"); an instant already in the past is skipped with a warning; per-target and per-user opt-outs are honoured.
  2. Relative offsets are expanded to absolute times when written.
- **Recommendation:** option 1.

## Q27: protocol lifecycle details

- **Blocks:** lifecycle and compile (P6-10), the todos plugin (P8-5).
- **Context:** protocols move through planned, in progress, draft and published. Relative todo reminders are anchored at `drafted_at`. Items (todos, motions) are indexed from the text.
- **Options and recommendation:**
  - Publishing only from `draft` (recommended).
  - `draft → in-progress` (reopening) allowed (recommended).
  - `drafted_at` set at the first draft and never reset (recommended), or set at the latest compile.
  - In `draft`, items follow the text only at an explicit compile or at publishing (recommended), or continuously.

## Q28: the people plugin's scope and dependencies

- **Blocks:** the people, attendance, todos and motions plugins (P8-0, P8-1, P8-5, P8-6).
- **Context:** groups of people could live inside `builtin:people` or in a separate plugin. Attendance needs people; todos and motions can use them. Todo targets and attendance guests could become people and people groups.
- **Options and recommendation:**
  - Groups inside `builtin:people` (recommended), or a separate plugin.
  - `attendance` requires `people`; `todos` uses it optionally (already decided); `motions` uses it optionally (recommended).
  - Todo targets and attendance guests become people and people groups (recommended).
