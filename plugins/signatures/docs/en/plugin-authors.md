---
title: Signatures for plugin authors
order: 64
audience: developer
---

# Signatures for plugin authors

Your plugin can wait for the signatures of a protocol and use its signed copy. Declare `tingbok:signatures` as an optional dependency.

## Exports

Both answer for the user your code acts for, like `ctx.protocols`.

| Export | What it does |
| --- | --- |
| `statusOf(protocolId)` | The `state` (`waiting` for the approval of the minutes, `open` or `signed`) and the names of the `missing` roles. Undefined if the protocol needs no signatures, is not published, or may not be read. |
| `signedPdf({ protocolId, version })` | The signed copy as `bytes`, with a `filename`. `version` is `public` (the default) or `internal`. Undefined until every role has signed, and for readers who may not read that version. |

```ts
const signatures = ctx.plugins.get("tingbok:signatures");
const copy = await signatures?.signedPdf({ protocolId });
```

The copy starts with the published PDF, byte for byte. With certificates it also holds the signatures (PAdES), so never change it. Asking for it again gives the same bytes, unless its signatures are simple ones and the name of somebody who signed was removed since. If the published file is missing or was changed, `signedPdf` throws an error.

## Events

| Event | When |
| --- | --- |
| `tingbok:signatures/signatures.requested` | A published protocol can be signed from now on. |
| `tingbok:signatures/protocol.signed` | The last missing role signed. |

Both carry `protocolId` and `typeId`, and arrive at least once. The protocol may have been unpublished in the meantime, so ask `statusOf` before you act.

```ts
ctx.hooks.after("tingbok:signatures/protocol.signed", async ({ protocolId }) => {
	const signatures = ctx.plugins.get("tingbok:signatures");
	const copy = await signatures?.signedPdf({ protocolId });
	if (copy) await keep(copy.filename, copy.bytes);
});
```
