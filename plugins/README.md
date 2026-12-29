# Official plugins

Each folder here is one official plugin of Tingbok, with the id `tingbok:<folder>`. None is part of the default build or image. An operator adds a plugin to an image of their own, exactly like a third-party plugin: see [Installing plugins](../docs/en/installing-plugins.md#official-plugins).

The namespace `tingbok:` is only a convention. The app and the image builder have no special case for it, and they do not reserve it: what you install is decided by the repository you name.

| Plugin | What it does |
| --- | --- |
| [`ai-assist`](ai-assist/docs/en/ai-assist.md) | Transcripts of recordings and suggested texts for the minutes, through an AI service of your choice |
| [`archive`](archive/docs/en/archive.md) | Files published protocols in Nextcloud, on another WebDAV server or in Paperless-ngx |
| [`ballots`](ballots/docs/en/ballots.md) | Votes on motions in the room and on people's own devices, by name or in secret |
| [`chat`](chat/docs/en/chat.md) | Messages in the channels of Slack, Mattermost, Discord and others about protocols, decisions and todos, and reminders of meetings |
| [`circulation`](circulation/docs/en/circulation.md) | Resolutions by circulation: a group votes without a meeting, and the next minutes record the result |
| [`feeds`](feeds/docs/en/feeds.md) | Atom and RSS feeds of the newly published public protocols |
| [`import`](import/docs/en/import.md) | Protocols of another instance and minutes in Markdown, brought into this one |
| [`office-export`](office-export/docs/en/office-export.md) | Protocols as files for Word and LibreOffice, beside the PDF |
| [`online-meetings`](online-meetings/docs/en/online-meetings.md) | Rooms for meetings on your own Jitsi or BigBlueButton server |
| [`polls`](polls/docs/en/polls.md) | Finds a date that suits everybody and plans the meeting, and asks questions, also without accounts |
| [`signatures`](signatures/docs/en/signatures.md) | Electronic signatures of published protocols by roles such as chair and minute taker |

## Working on a plugin

Create one as the `add-plugin` skill describes. "Official plugins" in [CONTRIBUTE.md](../CONTRIBUTE.md#official-plugins) has the rules, the commands and the release flow.
