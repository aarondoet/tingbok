# ADR 0094: Chat messages

- Status: accepted
- Date: 2026-12-28

## Context

`tingbok:chat` tells the channels of a chat what happens to the protocols of a meeting type. Webhooks do something similar for programs, but they carry IDs and links only. A message is read by people, some of whom may not read the protocol, and it goes to a service outside the instance. An address of a channel is a secret: whoever knows it can post there.

Events arrive at least once and on any instance, a service can be down for an hour, and an import can publish hundreds of old minutes at once.

## Decision

**Text comes from the public version only** (owner decision: titles, no names). The plugin runs at system level, so it cannot rely on the rights of a reader. It asks the owners of the data for what the public version shows: `motionsIn` of `builtin:motions`, and the new `publicText` of `builtin:todos`. When the latest state of an item is internal, there is no message. Mentions and mail addresses are cut out of a title. The message is written when the event arrives, in the language of the channel.

**Decisions and assignments are announced at once, also from drafts** (owner decision). Nothing is announced about a meeting that was more than 30 days ago, so that importing old minutes stays quiet. Messages of a rule have no such limit, because somebody set the rule up on purpose. Reminders are such rules, not a setting of the plugin.

**A message is a row before it is sent**, unique for its channel and occasion. The occasion is the ID of the event, which `after` handlers now get (`event.id`), or the run of the rule. A second delivery finds the row. A job sends it: an attempt first claims the row with the number of the attempt, so of several instances one sends. A second job, due when the claim ends, goes on if the instance stops in between. Pauses and the number of attempts are close to those of webhooks, and `Retry-After` is respected.

**The channels belong to the administrators.** Their addresses are sealed for their channel and leave the server only towards the service. Managers of a meeting type see names. The log shows a code for each failure, never the text of an error, which could hold the address, and the text of a message is deleted once it was sent.

**Two transports:** a webhook in Slack's format, and an Apprise API for everything else. Both are one `POST` through `ctx.http`, so the image gets nothing new.

Alternatives that were rejected:

- *Building on the webhooks of the core*: they are set up by administrators for programs, carry no text, and have no languages.
- *Announcing only what is published*: rejected by the owner, because a group wants to hear of its decisions on the same day.
- *Asking the protocol's text with the rights of the channel*: a channel has no account and no groups.

## Consequences

- A channel may learn of a decision in a draft that is changed later. Then a second message follows.
- A name that stands in a title as normal text cannot be recognised. The guide says so.
- A service that takes a message whose answer gets lost receives it twice.
- An approval or a decision more than 30 days after the meeting is not announced.
- Other plugins can change or hold back a message (`tingbok:chat/message.before-queue`).
