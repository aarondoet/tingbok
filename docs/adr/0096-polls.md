# ADR 0096: Polls

- Status: accepted
- Date: 2026-12-28

## Context

`tingbok:polls` lets people find a date and answer questions that decide nothing. Many of those who are asked have no account, and some are not in the directory at all. An organiser wants to post one link in a chat, while an anonymous poll must be really secret and count everybody once. The engine of `tingbok:ballots` has secret votes, but needs to know who may vote before the vote starts.

## Decision

**A poll belongs to whoever started it** (owner decision), not to a meeting type. Only the organiser runs it, and only the organiser and those who are asked can open it. Administrators get no page for the polls of others; polls that are over are in the data export of the instance, like all data. Whoever may edit a meeting type can start one, the same people who may create calendar events with invitations. What becomes of a date is checked when it is chosen: the organiser needs the right to create protocols of the type, or events in the calendar.

**Everybody who takes part is a row of the poll**, whether they come from the directory, a mail address or the link for everybody. That row, not the person, is the voter of an anonymous poll in the engine, so people outside the directory can vote in secret as well.

**Links are random tokens**, kept sealed (to write them into a reminder) and as a hash (to find them). A personal link stands for one row. Whoever has an account never gets one. The link for everybody stands for the poll: the first answer through it makes a row and gives a personal link to it, so that later changes need no name. Names entered there are marked wherever they are shown, because nobody checks them. The number of people who come through one link in an hour is limited.

**An anonymous poll has no link for everybody and one choice** (owner decision). The engine gives each voter one paper; without a list of voters, one person could vote many times, or the server would have to remember who answered.

**A meeting invites its own people** (owner decision). The plugin plans a protocol of the chosen type, once for each poll, and leaves the invitations to the meetings plugin. Two minutes later it asks that plugin who was invited and writes to everybody else. An event of the calendar invites everybody of the poll itself. It is created with the organiser's own rights.

**Every step can be repeated.** Opening, ending and deciding work under the lock of the poll's row and do nothing when another instance was first. A page that is opened after the deadline, but before the job that ends the poll, ends it itself.

Alternatives that were rejected:

- *A link for everybody in anonymous polls, without protection*: rejected by the owner. It would look secret without being so.
- *Showing the numbers of a question to whoever has answered*: rejected by the owner, because they influence later answers.
- *A list of guests for a single meeting*: rejected by the owner. It would need a new way to invite people in the meetings plugin.
- *Changing the dates of a running poll*: answers would then belong to dates people never saw. Deleting the poll and starting a new one is clearer.

## Consequences

- Whoever has a personal link can answer in that person's name, and the link for everybody can be used many times. The forms, the mails and the guide say so.
- Mails hold the title, a date and a link. Mail addresses are shown to the organiser only.
- People who came through the link for everybody get no mails and cannot be invited to an event, because their address is unknown.
- When the organiser's account is deleted, their polls are deleted too, because nobody else could run them.
- Somebody who is invited to the meeting more than two minutes after it was planned may get both mails.
