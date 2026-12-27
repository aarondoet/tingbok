---
title: Video services for plugin authors
order: 60
audience: developer
---

# Video services for plugin authors

Other plugins can use what this one offers. Declare `tingbok:online-meetings` as an optional dependency.

- `roomOf` says when the room of a meeting is open, for whoever your code acts for.
- The event `tingbok:online-meetings/meeting.joined` reports each person who was sent into a room.
- `registerProvider` adds a video service.

## Adding a video service

`tingbok:online-meetings` runs meetings on Jitsi and BigBlueButton. For any other service, register a provider in your setup, and again when that plugin is enabled later:

```ts
ctx.plugins.get("tingbok:online-meetings")?.registerProvider({
	id: "rooms",
	label: m.service_name,
	isReady: async (typeId) => (await accountOf(typeId)) !== undefined,
	open: async (room) => createRoom(room.id, room.name),
	joinUrl: async (room, person) => linkFor(room.id, person.name, person.moderator),
});
```

- An admin chooses the service for each meeting type. What yours needs to know about a type is in your plugin's own settings; `isReady` says whether they are complete. It is asked for every meeting in a list, so answer from your own data and never wait for another server. Without it, the service can always be used.
- `open` runs when somebody joins, once for everybody who joins within a few seconds. It runs with the rights of a visitor: use `ctx.asSystem` to read or store more. Leave it out when rooms open by themselves.
- `joinUrl` runs for the person who joins, and returns the link into the room.
- When either of them throws, people are asked to try again and the log shows the message of the error, so leave secrets out of it.
- `room.id`, `room.name`, `person.id` and `person.name` are meant for the service. `room.protocolId`, `room.typeId` and `person.userId` are for looking something up in Tingbok: do not send them.
- While your plugin is off, the meetings that use it have no room. They never move to another service.
