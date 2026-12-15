# ADR 0057: API writes go through the collaboration write path, as the key

- Status: accepted
- Date: 2026-12-15

## Context

The REST API of ADR 0056 reads. Integrations also need to add text to a protocol and to publish it. Two things constrain how: a protocol's text is changed only through the collaboration log (every change is an update with its author, recorded in the attribution), and an API key belongs to no user (ADR 0055), so a write cannot be attributed to a person. Agenda items have no stored id: they are found by their heading, and their public anchor (the slug of the title, or `internal-<n>`) is the identity links and the todo appearances already use.

## Decision

- **An API write is an update of the log with the key as its author.** The update kind is `api` (a new value of the update log's author kind). The key's id is stored with the update and with its attribution row, and the attribution reports the key, never a user. The check constraints require the key id exactly for `api` rows.
- **Appends go through the store's `appendIn`, under the protocol's exclusive lock.** The item is read from the current log, the text is inserted at its end and the difference is appended like any other change. The live rooms of every instance then read the update through the existing bus path.
- **A write notifies the rooms of its own instance after it commits.** The bus does not deliver an instance's own messages to its collaboration rooms (`ignoreOwn`, because a room's own edits are already broadcast). An API write made on an instance calls `notifyOpenRooms` after its transaction commits, so that instance's editors see it too.
- **An append never changes the outline.** The item is addressed by its anchor. The appended Markdown must keep the agenda's anchors, titles and internal markers: a body that adds a level-2 heading, or opens a fence across the next item, is refused. So an append can never trip the agenda lock; content stays editable on a locked agenda, as the lock intends.
- **Only an API key writes.** A signed-in session or a visitor gets 401 on a `POST`. This removes the cookie-authenticated write path, so there is no CSRF surface on the API.
- **Publishing reuses the publish flow.** `POST /protocols/{id}/publish` calls the same `publishProtocol` as the UI, with the key as the audit actor and the version the request names as the optimistic check. The lint gate applies: an error that blocks publishing refuses the request, with no ignore switch in the API.
- **Permissions.** Append needs `core:protocol.edit` on the protocol; publish needs `core:protocol.publish`. A key that can read but not edit gets 403; a key that cannot read a protocol gets 404, as for a missing one. A frozen protocol is refused with 409 whatever the key.

## Consequences

- The update log, the attribution rows and their check constraints gain the `api` kind and a nullable key column (an expand migration; nothing is removed).
- Blame and history show API writes as "An API key", and the attribution endpoint reports the key id. The key's name is not shown in the text history.
- Other writes that do not go through the API (restoring a version, front-matter edits from the editors) still do not reach the open rooms of their own instance, because the bus skips an instance's own messages. That gap predates this decision and is not closed by it; the same `notifyOpenRooms` call would close it.
- The append body is limited to 20 000 characters, and an item cannot be created, removed or moved by an append; a change of that kind is a structure change and is made in the editor by a user with the override.

Related: [ADR 0055](0055-system-api-keys.md) (the keys), [ADR 0056](0056-rest-api.md) (the reads and the operations).
