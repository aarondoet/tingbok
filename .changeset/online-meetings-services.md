---
"@tingbok/plugin-online-meetings": minor
---

Added video services of other plugins: they appear beside Jitsi and BigBlueButton in the settings of a meeting type. While the plugin of a chosen service is off, the meetings have no room, and they never move to another server.

For plugin authors: `registerProvider` adds a video service, `roomOf` says when the room of a meeting is open, and the event `meeting.joined` reports each person who was sent into a room.
