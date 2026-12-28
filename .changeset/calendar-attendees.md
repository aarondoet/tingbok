---
"tingbok": minor
---

Added invitations to events: when you create an event you can invite people, groups and mail addresses. Everybody gets a mail with links to accept, decline or answer maybe, also without an account. The new page "Events" lists your invitations and the events you created, with the answers.

Added invitations to meetings: the expected members of a meeting type are invited by mail to each planned meeting, and the attendance panel shows their answers.

For plugin authors: events of `builtin:calendar` can have `attendees`, `attendeesOf` lists the answers and `attendee.replied` reports each one. `builtin:meetings` has `repliesOf`, `builtin:attendance` has `expectedPeople` and reports `expected.changed`.

Upgrade: with the calendar, attendance and mail plugins set up, members get invitations for every planned meeting whose type has an expected group. If a rule of a type already sends invitations, switch off "Invite the expected members by mail" in the meeting settings of that type, or remove the rule.
