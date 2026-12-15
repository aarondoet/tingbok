# The REST API

The instance serves a REST API under `/api/v1`. Its operations, their permissions and their schemas are listed on the instance's `/docs/api` page and in the OpenAPI 3.1 document at `/api/v1/openapi.json`. This page explains how to call it.

## Calling the API

- **Keys.** An admin creates an API key with the scopes it should hold (see [API keys](../hosting/api-keys.md)). Send it as `Authorization: Bearer <key>`. A key holds exactly its scopes on every meeting type.
- **Sessions.** A signed-in user may call the API with their session cookie. The user's own permissions apply.
- **Visitors.** Without either, a request is anonymous: it sees only what the policy opens to visitors (published protocols of meeting types that allow anonymous reading).

## Answers and errors

Answers are JSON, except a protocol's text, which is `text/markdown`. Errors are JSON too, with a `code`: `unauthenticated` (401), `forbidden` (403), `not-found` (404), `invalid-input` (400), `method-not-allowed` (405) and `rate-limited` (429, with `Retry-After`).

A resource you may not read is answered as missing, so the answer does not reveal which protocols exist. A visitor who asks for something that needs a sign-in gets 401.

## Protocol text

`GET /api/v1/protocols/{id}/markdown` answers the **public** version by default, even for a reader of internal parts. Ask for `?version=internal` to get the internal version. A caller without the internal permission gets 403 for that version, never the public text in its place.

## Budgets

- An API key may make 120 requests a minute.
- An anonymous visitor may make 60 requests a minute from one address.
- Signed-in requests are not counted by the API budget.

Budgets are counted in the database, so they hold across instances. A request over budget is answered 429 with `Retry-After` in seconds.

## Versioning

This is version 1 of the API (the `/api/v1` prefix). Changes that break existing clients get a new prefix; additions do not.

## Not yet in the API

Agenda, attachments and the audit log are not yet readable through the API, and writes (appending to the agenda, publishing) and webhooks come with later releases.
