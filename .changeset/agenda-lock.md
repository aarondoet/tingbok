---
"tingbok": minor
---

Added the agenda lock. Once a protocol's agenda is locked (by a rule, or by the lock rule action), users without the override can no longer change its headings or their order: the editors show a notice, disable the move controls and refuse such a change, and the server refuses it for every editor, so a change from a second window or an out-of-date editor is refused too: the page then shows the reason and locks its editors at once. A lock set while a page is open shows after the page is reloaded. The text under the headings stays editable. Users with the override (the manage level of the meeting type) can still change the agenda, and each such change is recorded in the audit log.
