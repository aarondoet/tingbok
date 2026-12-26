# ADR 0070: Plugins add server-rendered badges to a protocol's title

- Status: accepted
- Date: 2026-12-23

## Context

`builtin:meetings` records whether the minutes of a published protocol were approved ("approved on 5 January 2027", "approved by circulation", "the approved version was changed"). Readers must see that state on the protocol page of the app and on the public page of a published protocol.

The public page is rendered on the server and must work without JavaScript; it is the same for every reader and cached for a short while. Plugin components in slots load their data in the browser through actions after mounting, so a slot cannot show server data without JavaScript. The SDK's `protocol.header` slot is declared but no page renders it.

Other plugins will want the same kind of label later: a signature plugin ("signed by 2 of 3"), an archive plugin ("archived").

The state often refers to another protocol (the meeting that approved the minutes). Whether a reader may follow that reference depends on the reader and on the page: on the app page a signed-in reader may read the protocol in the app, while the public page is read as the anonymous actor and may only link a published protocol of a type that allows anonymous reading. A plugin should not have to repeat these rules.

## Decision

- **A collect hook `protocol.badges`** in the SDK's core hook points. Payload: `protocolId`, `typeId` and the reading `actor`. Each handler answers with a list of `ProtocolBadge`:
  - `label`: the text, already in the reader's language (the plugin's messages resolve in the request's locale); it carries the whole meaning;
  - `tone`: `neutral`, `success` or `warning`, which only supports the text with a colour;
  - `protocolId` (optional): a protocol the badge refers to.
- **Core runs the hook in the page loads** of the protocol page (with the signed-in reader) and of the public page (with the anonymous actor, since that page is the same for everyone), and renders the badges on the server under the `h1`, before the text. The public page's ETag includes them.
- **Core resolves the referenced protocol.** It adds a link with the protocol's public label (the type's name and the date, never a title from the text) only when the reader may read that protocol: on the app page with `core:protocol.read`, to `/protocols/<slug>`; on the public page only when that protocol is published, its type allows anonymous reading, and the anonymous actor may read it, to its public address. Otherwise the badge shows its label alone.
- A badge is metadata a plugin chooses to show to everyone who may read the protocol. A plugin must not put internal text into a label; the confidentiality suite covers the path.

## Consequences

- Badges work without JavaScript and in every theme and language, and they are part of the cached public page.
- Plugins never build links to other protocols themselves, so they cannot leak the existence or address of a protocol a reader may not read.
- The hook runs on every protocol page view: handlers must be quick (one indexed query). A failing handler is handled by the hooks engine like any collect handler.
- The `protocol.header` slot stays declared and unrendered; client components that need an interactive header can still be added to it later. *Amended 2026-12-26 (B10): the app's protocol page renders the slot below the badges. Badges stay the way to show a state without JavaScript and on the public page.*
- The SDK change is additive (a new hook point and type), a minor bump of the SDK's 0.x version, and changes the API snapshot.
