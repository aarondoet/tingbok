---
title: AI assistant
order: 19
audience: user
---

# AI assistant

The **AI assistant** plugin helps with writing minutes. It turns the recording of a meeting into a transcript, and suggests a text for an agenda item from the transcript or from your notes. You decide what enters the protocol, and nothing written by AI is published before somebody has checked it.

The work is done by an AI service that your administrators choose, on the internet or on a server of your own. Everything is off until they add one and somebody allows it for a meeting type.

## What is sent, and when

Nothing is sent by itself. A request goes out only when somebody uploads a recording or asks for a text.

| Action | What the service gets |
| --- | --- |
| Uploading a recording | The recording, in parts of ten minutes. Afterwards the service for texts gets the transcript and the titles of the agenda items, to find where each item begins. |
| **Suggest a text**, from the transcript | The title and the notes of this agenda item, and the passage of the transcript that belongs to it. |
| **Suggest a text**, from the notes | The title and the notes of this agenda item. |

A recording always counts as internal, because nobody knows beforehand what will be said in it. It is sent only where the meeting type allows internal content.

Before you use the assistant for the first time, you read the **Notice about data protection** of your administrators. If they change it, you are asked again.

## From a recording to a transcript

You find the assistant beside the editor of a protocol that is not published yet.

1. Under **Upload a recording**, choose the file. Common sound and video formats work, such as MP3, M4A, WAV and MP4.
2. Read the notice, and confirm that **everybody who was present has agreed** to the recording and to its transcription. In many countries it is a crime to record a meeting without this agreement. Your name and the time are stored in the audit log.
3. Choose **Upload and transcribe**, and keep the page open until the upload is complete.

Your browser shrinks the recording and uploads it in small pieces. If the upload is interrupted, choose the same file again: it goes on where it stopped. A protocol takes up to ten recordings of up to ten hours each.

The transcript appears part by part, also when you have left the page. A machine wrote it, so expect mistakes, above all in names and numbers. It does not say who is speaking. With some models the times are only estimates.

### Where each agenda item begins

When the transcript is complete, the AI looks for the place where each agenda item begins. Check these places: at each item you can choose another passage under **Begins in the transcript at**, or **Does not appear**. **What was said** shows the passage that a suggestion is written from.

## Suggested texts

Choose **Suggest a text** at an agenda item. This works without a recording too: then the text is written from the notes in the protocol. It can take a few minutes, and you can go on working.

- **Put into the protocol** adds the text at the end of the agenda item, marked as written by AI.
- **Discard** deletes the suggestion.

### Checking a text

In the protocol the text stands in a marked block, **Written by AI, not checked yet**. Compare it with what was said and correct it. Then choose **Checked** at the block in the preview, and it becomes normal text. PDFs and other exports of a draft show the mark too.

**A protocol with an unchecked block cannot be published.** You can also delete the block. In the source text it looks like this:

````markdown
```ai-text
---
from: transcript
---
The group compared three offers and chose the second one.
```
````

If you work in the source text only, delete the lines around the text instead of choosing **Checked**.

## How long things are kept

| What | Deleted |
| --- | --- |
| Recording | As soon as it is transcribed, part by part |
| Transcript and suggestions | When the protocol is published, and after 30 days at the latest |

No setting makes this longer. Everybody who may edit the protocol can read the transcript, and can delete a recording with its transcript earlier. Neither ever becomes part of the protocol or its history.

Only the text you put into the protocol stays. The service may keep copies of its own: what it does with them is up to its operator, and should be in the notice.

## Setting up a meeting type

Whoever manages a meeting type opens it and goes to **AI assistant**:

| Setting | Meaning |
| --- | --- |
| **Service for suggested texts** | Gets the title and the notes of an agenda item when somebody asks for a text. |
| **This service may also get internal content** | It then also gets internal agenda items and transcripts. Without this, suggestions come from public notes only. |
| **Service for recordings** | Hears recordings. Only services that may get internal content are listed. |
| **Wishes for the texts** | How the texts should read, in your own words, for example “Only results, no names”. Without any, they are short and neutral. |

The rules that the AI adds nothing that was not said, and writes in the language of the protocol, always apply. No rule makes a language model reliable, which is why every text has to be checked.

## For administrators

### Writing the notice

Open **Administration**, then **Plugins**, and write the **Notice about data protection** in the settings of the AI assistant. Without it nobody can use the assistant. Say which services get what, where they are, who operates them, how long they keep data, and which rules hold in your organisation.

### Adding a service

Under **AI services**, choose **Add a service**. Every service with the interface of OpenAI works: `chat/completions` for texts and `audio/transcriptions` for recordings.

| Field | Meaning |
| --- | --- |
| **Name** | Managers of meeting types see it. Say in it where the service is. |
| **Address** | The start of the interface, usually ending in `/v1/`, such as `http://ollama:11434/v1/`. |
| **API key** | Stored encrypted and never shown again. Leave it empty if the service needs none. |
| **Model for texts** | The name the service gives it. Empty when the service writes no texts. |
| **Model for recordings** | The same for transcripts, such as `whisper-large-v3`. |
| **This service may get internal content** | Without this, no meeting type can use it for internal parts, transcripts or recordings. |

For texts on your own machine, a model with 4 billion parameters or more is a sensible start. Smaller ones miss agenda items and often answer in English. If that happens, write the language into the **Wishes for the texts**, for example “Write in German”. A model that “thinks” before it answers can take many minutes without a graphics card.

Then choose **Test**: Tingbok sends each model a short request without any content of yours.

If you change the address, the service counts as a new one. Each meeting type then has to choose it again, so that no content goes to a place that nobody agreed to.

### Services on a private network

Tingbok calls public addresses with `https://` only. If a service has a private address, such as an Ollama beside Tingbok, the operator of the instance names it in the environment variable `AI_ASSIST_ALLOW_PRIVATE`:

| Value | Meaning |
| --- | --- |
| `ai.lan` | This host may have a private address. |
| `http://ollama:11434` | The same, and it may be called without encryption. |
| `*` | Every private address may be called. |

Several entries are separated by commas.

### When a service does not answer

Tingbok tries each request up to five times, over some minutes, and longer if the service asks for a pause. Then the protocol shows the reason, with **Try again**. A wrong key or an unknown model fails at once. A finished part of a recording is not transcribed again.

One person can ask for up to 60 texts in an hour and start up to 40 recordings in a day.

### Browsers

Browsers compress recordings only on pages with `https://`. Without that, the parts are about ten times as large, and the upload takes longer.
