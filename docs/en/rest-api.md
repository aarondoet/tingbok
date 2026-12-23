---
title: The REST API
order: 10
audience: developer
---

# The REST API

The instance serves a REST API under `/api/v1`. Its operations, their permissions and their schemas are listed on the instance's [operations page](/docs/api) and in the OpenAPI 3.1 document at `/api/v1/openapi.json`. This page explains how to call it.

## Calling the API

- **Keys.** An administrator creates an API key with the scopes it should hold (see [API keys](api-keys.md)). Send it as `Authorization: Bearer <key>`. A key holds exactly its scopes on every meeting type.
- **Sessions.** A signed-in user may read through the API with their session cookie. The user's own permissions apply.
- **Visitors.** Without either, a request is anonymous: it sees only what is open to visitors (published protocols of meeting types that allow reading without signing in).

## What you can read

Meeting types, protocols with filters and pages, and for each protocol its text, agenda, attachments with their files, saved versions, authorship and diagnostics. Keys with the scope `core:audit.read` also read the audit log. Plugins add routes of their own under `/api/v1/plugins/<namespace>/<name>/`.

## Protocol text

`GET /api/v1/protocols/{id}/markdown` answers the **public** version by default, even for a reader of internal parts. Ask for `?version=internal` to get the internal version. A caller without the internal permission gets 403 for that version, never the public text in its place.

`GET /api/v1/protocols/{id}/export.zip` answers a ZIP with the text, the attachments and a `manifest.json`. The same rules apply: the public version by default, and `?version=internal` for the whole text and every attachment. The [data export](data-export.md#the-zip-of-one-protocol) page describes the files.

## Writing

Two operations write, and only with an API key:

- `POST /api/v1/protocols/{id}/agenda/{anchor}/append` with `{ "markdown": "…" }` adds text to the end of an agenda item (`core:protocol.edit`). Take the anchor from `GET …/agenda`. People who have the protocol open see the text at once, and the history names the API key as its author. The text has at most 20,000 characters and must not contain an agenda heading or an unclosed block.
- `POST /api/v1/protocols/{id}/publish` with `{ "version": 7 }` publishes a draft (`core:protocol.publish`). The version is the one `GET /api/v1/protocols/{id}` gives; if the protocol has changed since, the request is refused. The same problems block it as in the publish dialog; `GET …/diagnostics` lists them.

## Answers and errors

Answers are JSON, except a protocol's text, which is `text/markdown`, and files. Errors are JSON too, with a `code`:

| Status | Meaning |
| --- | --- |
| 400 | The input is not valid (`invalid-input` and more specific codes). |
| 401 | The request needs a sign-in or a valid key (`unauthenticated`). |
| 403 | The caller may not do this (`forbidden`). |
| 404 | There is no such thing, or the caller may not see it. |
| 405 | The address does not know this method (`method-not-allowed`). |
| 409 | The state does not fit, for example `publish-blocked`, `protocol-changed` or `protocol-read-only`. |
| 429 | Over budget (`rate-limited`), with `Retry-After` in seconds. |

A resource you may not read is answered as missing, so the answer does not reveal which protocols exist. A visitor who asks for something that needs a sign-in gets 401.

## Budgets

- An API key may make 120 requests a minute.
- An anonymous visitor may make 60 requests a minute from one address.
- Signed-in requests are not counted by the API budget.

Budgets are counted in the database, so they hold across instances.

## Being told instead of asking

To react when something happens, such as a published protocol, use [webhooks](webhooks.md) rather than asking again and again.

## Versioning

This is version 1 of the API (the `/api/v1` prefix). Changes that break existing clients get a new prefix; additions do not, so ignore fields you do not know.
