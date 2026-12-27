# ADR 0078: Online meetings on the operator's own video server

- Status: accepted
- Date: 2026-12-25

## Context

`builtin:meetings` lets a meeting block name the URL of an online meeting, and each meeting type can have a default URL. Somebody still has to create the room elsewhere and paste the address. The official plugin `tingbok:online-meetings` runs the rooms on a Jitsi Meet or BigBlueButton server of the operator.

Four facts shaped the design:

- **A generated URL cannot be written into the meeting block.** The block belongs to the previous protocol, which is usually published and frozen when the meeting takes place. Meetings of a recurrence have no block. The text of a block is also as public as the protocol, and a room link is not.
- **The links into a room are personal.** A Jitsi token and a BigBlueButton join link carry a name and a role. Cards, calendar events and invitations carry one URL for everybody.
- **Tingbok has no chair.** The role of an attendee is free text, and the attendance is often empty before a meeting.
- **The ID of a protocol is no secret.** Feeds and pages show it to public readers, so a room name made from it could be guessed.

## Decision

**A hook point in `builtin:meetings`.** `builtin:meetings/meeting.url` (`resolve`, payload `{ protocolId, typeId }`) supplies the URL of a meeting whenever it is shown or sent. The order is: the URL in the block, the supplied one, the default of the meeting type. Nothing is stored. A supplied URL must be one that a block could name, or one of the site itself; any other is logged and ignored.

**One link for everybody.** The supplied URL is a route of the plugin (`/api/v1/plugins/tingbok/online-meetings/join/<protocol>`). It asks a visitor to sign in, checks access and time, and redirects to the video server with a link made for that person. Everybody it cannot let in gets a page of the plugin that says when the room opens. People without an account cannot join through it. The answer is never cached, and it sends no referrer.

**Rights.** Whoever may read the internal parts of a protocol may join. Whoever may edit it is a moderator. A plugin route could not ask that, so the SDK gets `ctx.access.canEdit(actor, protocolId)`, checked by the host like `canReadInternal`.

**Time.** The room opens a number of minutes before the start, set per meeting type (default 15). It closes when the protocol becomes a draft, and 24 hours after the start at the latest. A meeting without a time is open all day. Moderators have the same window. The times follow the zone from `getTimezone()`.

**Settings per meeting type**, not per instance: provider, address and secrets. The secrets are encrypted plugin settings. A new address, or a new app ID, needs its secret again. Otherwise somebody who manages a meeting type could point the address at a server of their own and collect links signed with a secret they never saw. BigBlueButton servers on private addresses have to be named in `ONLINE_MEETINGS_ALLOW_PRIVATE`.

**Names at the video server.** Rooms and people are named with an HMAC of their IDs, under a random key of the instance that is kept sealed in the plugin's schema. The server is told the name of the meeting type, the date, the display name of a person and whether they moderate. It gets no title, no account ID and no email address.

**Providers** implement one interface: an optional `open(room)` and `joinUrl(room, person, times)`.

Since B33 other plugins can add providers of their own (`registerProvider`); an administrator chooses them like the two below, and there is no fallback while their plugin is off.

- *Jitsi* is never called. With an app ID and a secret, each link carries an HS256 token for one room, valid for four hours at most and never longer than the window.
- *BigBlueButton* gets a `create` call for whoever joins, because a repeated call changes nothing. Its answer is shared through `ctx.cache` for ten seconds, so that a group that joins together costs one call, and so that a server that is down is not asked by each of them. Recording is switched off.

Alternatives that were rejected:

- *Writing the URL into the block before publishing*: every reader of the protocol would see the link, and recurring or published meetings would have none.
- *Storing the URL beside the meeting*: it goes stale when the settings change, and recurring meetings would need rows of their own.
- *Guest links for people without an account*: they need a public page, rate limits and a way to revoke them. They can be added later.
- *A setting that names the role of the chair*: it depends on attendance that somebody has to fill in before the meeting.

## Consequences

- The hook is asked for each meeting in a list, so a handler must answer from its own data and never wait for another server.
- An event that is already in a calendar gets the link at its next update.
- Jitsi without tokens cannot be protected: whoever knows the address of a room can enter it at any time, and the first person moderates. The guide says so and recommends tokens.
- Jitsi takes the moderators from the token only when the server is set up for it (`ENABLE_AUTO_OWNER=false` and the module `token_affiliation`).
- People who are in the room when the window closes stay there. The plugin does not end meetings.
- When the encryption key of the instance changes, the key of the rooms is lost and made anew. The rooms then have new names, and the secrets of the servers must be entered again.
- `builtin:meetings` is a required dependency, from version 0.9.0.
