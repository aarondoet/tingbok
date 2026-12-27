---
title: Online meetings
order: 10
audience: user
---

# Online meetings

The **Online meetings** plugin gives every meeting of a meeting type a room on your own video server: **Jitsi Meet** or **BigBlueButton**. People join with one click from Tingbok, and the room opens shortly before the start. It builds on the **Meetings** plugin, which has to be enabled.

## Joining a meeting

The room of a meeting appears in these places, for everyone who may read the internal parts of the protocol:

- beside the protocol of the meeting, under **Online meeting**;
- as **Join online** in the Next meeting card and on the dashboard;
- as the link of the meeting in calendars, if the **Calendar** plugin is enabled;
- in the calendar file of an invitation, if the **Mail** plugin is enabled.

The link in cards, calendars and mails is the same for everybody. It asks you to sign in if you are not, and takes you into the room when it is open. Before that, it shows a page that says when the room opens. The link is safe to forward: people without an account, or without the right to read the internal parts, cannot join through it.

If the video server does not answer, the page shows a message. Wait a few seconds and try again.

## When the room is open

- The room opens some minutes before the start. The administrator of the meeting type sets how many; the default is 15.
- It closes when the protocol becomes a draft, and 24 hours after the start at the latest.
- A meeting with a date and no time can be joined all day.

After that nobody can join from Tingbok any more. Whoever is still in the room stays there until they leave.

## Who moderates

Everyone who may edit the protocol joins as a moderator, and everybody else as a normal participant. On a Jitsi server without tokens, Tingbok cannot decide this: there, the first person in the room is the moderator.

## A meeting in another place

A **url** in the meeting block of a protocol goes first. Such a meeting has no room of this plugin, and its links lead to the address in the block. See the guide of the **Meetings** plugin.

## What the video server learns

- **About the meeting:** the name of the meeting type and the date. Neither the title of the protocol nor any text of it is sent. The name of the room is a random-looking code that cannot be guessed from the protocol.
- **About a person:** the name in Tingbok, whether they moderate, and an ID that is made for the video server only. It is not the ID of the account. No email address is sent. A Jitsi server without tokens learns nothing and asks for a name itself.

Rooms on BigBlueButton are created with recording switched off.

A service that another plugin adds may learn more. The guide of that plugin says what.

## For administrators

Each meeting type has its own video server. Open the meeting type, go to **Online meetings** and choose the **Video server**. Then set the minutes before the start and the address of the server. The settings are saved with the meeting type. A secret is stored encrypted and never shown again: leave its field empty to keep it. When you change the address, enter the secret again.

An event that is already in a calendar gets the link at its next update, for example when the date of the meeting changes.

### Jitsi Meet

Enter the address of the server, such as `https://meet.example.org`. There are two ways to run it:

- **Without tokens:** leave **App ID** and **App secret** empty. Anybody who learns the address of a room can enter it at any time, also after the meeting and without an account.
- **With tokens (recommended):** set up token authentication on the Jitsi server and enter its app ID and app secret. Tingbok then signs a token for each person and room, valid for four hours at most and never longer than the meeting. Without a token the server lets nobody in.

With tokens, Jitsi has to take the moderators from the token. In the Docker setup of Jitsi, that means:

```
ENABLE_AUTH=1
AUTH_TYPE=jwt
JWT_APP_ID=tingbok
JWT_APP_SECRET=<a long random text>
ENABLE_AUTO_OWNER=false
XMPP_MUC_MODULES=token_affiliation
```

`ENABLE_AUTO_OWNER=false` keeps Jitsi from making the first person a moderator, and the module `token_affiliation` reads the moderators from the token. Current versions of Jitsi bring the module along. For older ones it is in the collection of community modules (`jitsi-contrib/prosody-plugins`) and has to be installed. Check with two accounts, one that may edit the protocol and one that may not, that only the first one moderates.

### BigBlueButton

Run `bbb-conf --secret` on the server and enter the **URL** and the **Secret** it prints. Version 2.4 or later is needed. Tingbok creates the room when the first person joins.

### Servers on a private network

Tingbok calls a BigBlueButton server itself, and it calls public addresses only. If your server has a private address, the operator of the instance names it in the environment variable `ONLINE_MEETINGS_ALLOW_PRIVATE`:

| Value | Meaning |
| --- | --- |
| `bbb.lan` | This host may have a private address. |
| `http://bbb.lan` | The same, and it may be called without encryption. |
| `*` | Every private address may be called. |

Several entries are separated by commas. A Jitsi server is never called by Tingbok, only by the browsers of the people who join, so it needs no entry.

### Services of other plugins

Other plugins can add a video service. It then appears in the list under **Video server**, and it has its own settings in its plugin. If that plugin is turned off, the meetings of the type have no room until it runs again or you choose another server. They never move to another server by themselves.

## Limits

The plugin itself creates no rooms at Zoom, Microsoft Teams or other services. Without a plugin that adds the service, put the link of such a meeting into the **url** of its block. It does not record meetings, and it does not fill in the attendance from who joined.
