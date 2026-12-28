---
title: Chat
order: 14
audience: user
---

# Chat

The **Chat** plugin posts short messages in the channels of a chat when something happens to the protocols of a meeting type, and reminds of meetings. It works with Slack, Mattermost, Rocket.Chat and Discord, and with every service that an **Apprise API** reaches, such as Microsoft Teams, Matrix or Telegram.

## What is announced

Each meeting type chooses its channels, and for each channel what is announced there:

| Announcement | When |
| --- | --- |
| **Protocol published** | A protocol was published. |
| **Protocol approved** | The protocol of a meeting was approved, by a decision in a meeting or by circulation. Needs the **Meetings** plugin. |
| **Motion decided** | A motion was accepted or declined, or the decision changed. Needs the **Motions** plugin. |
| **Todo assigned** | Somebody was made responsible for a todo. Needs the **Todos** plugin. |

Decisions and todos are announced as soon as a draft contains them, before it is published. If a decision is corrected in the draft, the channel gets a second message. Todos that are due are not announced: the people responsible get their own reminders.

A message looks like this:

> Board, January 5, 2027: Motion M-12 “Buy ten chairs” was accepted.
> https://tingbok.example.org/protocols/board-2027-01-05

**Old minutes stay quiet.** Nothing is announced about a protocol whose meeting was more than 30 days ago. So you can import or publish old minutes without filling a channel. Rules are not affected, see below.

## What a message never contains

- **Internal parts.** A message quotes only the public version of a protocol. A motion or a todo in an internal part is not announced at all.
- **People.** Mentions such as `@anna` and mail addresses in the text of a motion or a todo are replaced by `…`, and a message does not say who is responsible. A name that is written as normal text cannot be recognised, so it stays.

A message of a draft can still tell the channel about a decision before the protocol is public. The link asks people to sign in, and only shows what they may read.

## Choosing the channels of a meeting type

Whoever manages a meeting type chooses among the channels that the administrators created.

1. Open the meeting type and go to **Chat**.
2. Choose **Add a chat channel**, then the channel, and what to announce in it.
3. Save the meeting type.

## Reminders and other messages by a rule

The rules of a meeting type have the action **Send a chat message**. With it you remind a channel of a meeting, for example one day before the start, or tell it that the agenda is locked.

- **Channel** is where the message goes. The channel need not be chosen under **Chat**.
- **Text** can stay empty. The channel then gets a standard reminder in its own language. Write a sentence of your own for everything else, such as “The agenda is now fixed”.

The meeting type, the date and a link to the protocol are always added. Whatever you write goes to the channel as it is, so leave names and internal matters out. **Preview** shows the message for a protocol without sending it.

## For administrators

### Creating a channel

Open **Administration**, then **Plugins**, and go to **Chat channels**. Choose **Add a channel** and fill in:

- **Name:** the managers of the meeting types see it.
- **Service** and **Address:** see below. The address is stored encrypted and never shown again, because anybody who knows it can post to the channel. To keep it when you change something else, leave the field empty.
- **Language of the messages:** each channel has its own.

Then choose **Test**. A test message goes to the channel, and the list of the newest messages shows what became of it.

### Slack-compatible webhook

| Service | Address |
| --- | --- |
| Slack, Mattermost, Rocket.Chat | The address of an **incoming webhook**, which you create in the service. |
| Discord | The address of a webhook of the channel, with `/slack` added to its end. |

### Apprise API

[Apprise API](https://github.com/caronc/apprise-api) is a server of your own that passes messages on to many services. Store the addresses of your services there under a key, and enter the address with this key, such as `https://apprise.example.org/notify/board`. With a **Tag** only the services with this tag get the messages.

### Services on a private network

Tingbok calls public addresses with `https://` only. If your service has a private address, such as an Apprise API beside Tingbok, the operator of the instance names it in the environment variable `CHAT_ALLOW_PRIVATE`:

| Value | Meaning |
| --- | --- |
| `apprise.lan` | This host may have a private address. |
| `http://apprise:8000` | The same, and it may be called without encryption. |
| `*` | Every private address may be called. |

Several entries are separated by commas.

### When a message does not arrive

If a service does not answer or refuses a message, Tingbok tries again: nine times in all, over about two hours, with longer and longer pauses. The list **Newest messages** shows the last 100 messages with their status and the reason of the last failure. It does not show their text. After the last attempt a message is **Failed**, and you can send it again from there. The entries are deleted after 90 days.

In rare cases a message arrives twice, for example when a service takes it but its answer gets lost.

### Removing a channel

Meeting types and rules that use the channel send nothing there any more. Messages that are still waiting are dropped, and the entries of the channel disappear from the list.

## Limits

The plugin only sends. It takes no commands from a chat, and it sends no direct messages to people.
