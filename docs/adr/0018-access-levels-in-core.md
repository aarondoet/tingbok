# ADR 0018: Access levels and internal parts are a core feature

- Status: accepted
- Date: 2026-12-02

## Context

Minutes often contain parts that only a smaller group may read (personnel matters, negotiations). That boundary spans collaboration rooms, exports, the API, webhooks and search. A confidentiality boundary must not depend on a plugin an admin can disable.

## Decision

Core has three access levels per protocol: *public* (`core:protocol.read`, reads the public version), *internal* (`core:protocol.read-internal`, also reads internal parts, internal attachments, history and attribution) and *editorial* (`core:protocol.edit`, implies internal). Internal parts are marked in the Markdown text (a heading, a list item or a fence). The server derives a redacted public version (one placeholder per outermost internal part, hiding its size) and applies it on every read path through one function, `readProtocolText`. There is exactly one internal level.

## Consequences

- Every read path goes through `readProtocolText`; a lint rule bans reading document text elsewhere.
- Public readers never join collaboration rooms; history and attribution need internal access.
- A confidentiality test suite plants marker strings in internal parts and checks every read path.
- Several internal levels or per-part permissions are out of scope.
