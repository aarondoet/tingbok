---
paths:
  - "src/lib/server/**"
  - "src/plugins/**"
---

# Confidentiality of internal parts

Protocols have three access levels: public (`core:protocol.read`, reads the public version), internal (`core:protocol.read-internal`, also reads internal parts, internal attachments, history and attribution) and editorial (`core:protocol.edit`, implies internal).

- **Internal text leaves the server only through `readProtocolText(ctx, protocolId, actor)`**, which returns the public version unless the actor may read internal. Nothing outside `src/lib/server/protocol-access/` reads `document_state`, `document_version` or `published_markdown` (lint rule).
- A request for the internal version without `core:protocol.read-internal` is a **403**, never a silent downgrade.
- Collaboration rooms admit only internal (read-only) and editorial (read-write) readers. Public readers never join a room.
- History, attribution, restore and version diffs require `core:protocol.read-internal`.
- Webhook payloads carry metadata and links, never document text or internal titles. Search indexes internal text as separate internal entries, found only by readers allowed to read them. Page metadata, JSON-LD and sitemaps never contain internal text.
- When access lists or a user's groups change, every instance re-evaluates open collaboration connections and closes those that lost internal access.
- **Every new read path needs a confidentiality test:** add it to the confidentiality suite, which plants unique marker strings in every kind of internal scope and asserts that a public reader never sees them on that path.
