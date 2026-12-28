---
"@tingbok/plugin-chat": minor
---

Added the Chat plugin: it posts messages in the channels of Slack, Mattermost, Rocket.Chat, Discord or, through an Apprise API, many other services when a protocol is published or approved, a motion is decided or a todo is assigned. Administrators create the channels, and whoever manages a meeting type chooses among them. The new rule action "Send a chat message" reminds a channel of a meeting or posts a text of your own. Messages quote only the public version and leave out mentions and mail addresses. For a service on a private address, the operator sets `CHAT_ALLOW_PRIVATE`.
