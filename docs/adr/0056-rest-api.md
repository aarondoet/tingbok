# ADR 0056: The REST API reads through the policy and the protocol reader

- Status: accepted
- Date: 2026-12-15

## Context

Integrations need the instance's data over HTTP: meeting types, protocols, their text, history and attribution. Until now only plugins had HTTP routes, and the API keys of ADR 0055 were checked on those routes alone. The API must document itself, must not leak internal text, and must keep working when several instances serve it behind a plain load balancer.

## Decision

- **One definition per operation.** The core operations under `/api/v1` are declared once in `src/lib/server/api/operations.ts`: route, permission, input and output schemas (Valibot), and the handler. The router and the OpenAPI document both read these, so the document cannot drift from the code.
- **OpenAPI 3.1 from the same schemas.** The document is generated at request time from the core operations and the active plugin routes, with `@valibot/to-json-schema` (draft 2020-12). The Temporal codecs map to their string formats through an override. The contract test validates the document with `@scalar/openapi-parser`. Both are devDependencies: the production bundle does not contain them.
- **Reads only in this step.** The core API ships meeting types, the protocol list and metadata, `GET …/markdown?version=`, history and attribution. The write paths (`POST /append`, `POST /publish`) and the diagnostics endpoint are left to their own tasks.
- **Text only through the protocol reader.** Every protocol text answer comes from `readProtocolText` with the caller's actor. The version defaults to `public`, even for a reader of internal parts (SPEC §10.7); `version=internal` without `core:protocol.read-internal` is a 403. A visitor who may not read a resource gets 401, the same as for a missing one, so the answer does not reveal which protocols exist.
- **The caller.** A bearer token is an API key (ADR 0055): a refused key is 401, a limited one 429. Without a token, the request's own actor applies (a signed-in user or an anonymous visitor). A key is never combined with a session.
- **Budgets through the shared limiter.** A key keeps its 120 requests a minute (ADR 0055). Anonymous visitors share 60 requests a minute per address, counted in PostgreSQL, so the budget holds across instances. Signed-in requests are not counted by the API budget.
- **Plugin routes are listed in the document.** Each active plugin route appears under `/api/v1/plugins/<namespace>/<name>`, with its schemas when it declares them and a generic body when it does not. Its auth mode gives its security requirement.
- **`/docs/api` is server-rendered.** The page is built from the same document, lists each operation with the permission it needs and the callers it accepts, and reads without JavaScript.

## Consequences

- Every new core operation is one entry in `CORE_OPERATIONS`, with its handler, and it appears in the document and the docs page automatically.
- The confidentiality inventory names the API route as a text route; its gate is `readProtocolText` through the operations, and the confidentiality suite asserts the public reader sees no internal marker.
- The OpenAPI document is generated per request. It is small, and it reflects the plugins active on that instance, so it is never cached across instances.
- Agenda, attachments and the audit read are not yet in the core API. They need their own operations before the API covers all of SPEC §10.7.
- Changing a path, a schema or a permission of a core operation is an API change: a breaking one needs a new version prefix (the policy is on the docs page).

Related: [ADR 0055](0055-system-api-keys.md) (the keys and their budget).
