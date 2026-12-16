---
"tingbok": minor
---

Added the Meetings plugin. A `meeting` block in a protocol gets its own number when the protocol is compiled. Publishing the protocol plans the next meeting of its type as a planned protocol with the block's date, title, location and agenda; publishing again, or changing the date, updates that same protocol instead of creating another. Removing the block deletes its planned protocol while that is still planned. A "Next meeting" card in the protocol's sidebar lists the planned meetings. The dashboard shows a "Next meetings" list of the planned meetings of every meeting type a user may read. Meeting types with a recurrence get their coming meetings planned ahead; administrators set how far ahead, 14 days by default. With the Calendar plugin enabled, each meeting becomes a calendar event, tentative while planned and confirmed afterwards, for everyone who can read the type or for the groups set on the type. Without the Calendar plugin, meetings work as before.
