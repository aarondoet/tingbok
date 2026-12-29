---
title: Unterschriften für Plugin-Autoren
order: 64
audience: developer
---

# Unterschriften für Plugin-Autoren

Dein Plugin kann auf die Unterschriften eines Protokolls warten und dessen unterschriebene Fassung verwenden. Gib `tingbok:signatures` als optionale Abhängigkeit an.

## Exporte

Beide antworten für die Person, für die dein Code handelt, wie `ctx.protocols`.

| Export | Was er tut |
| --- | --- |
| `statusOf(protocolId)` | Der Stand `state` (`waiting` bis zur Genehmigung des Protokolls, `open` oder `signed`) und die Namen der fehlenden Rollen in `missing`. Undefined, wenn das Protokoll keine Unterschriften braucht, nicht veröffentlicht ist oder nicht gelesen werden darf. |
| `signedPdf({ protocolId, version })` | Die unterschriebene Fassung als `bytes` mit einem `filename`. `version` ist `public` (Standard) oder `internal`. Undefined, bis für jede Rolle jemand unterschrieben hat, und für alle, die diese Fassung nicht lesen dürfen. |

```ts
const signatures = ctx.plugins.get("tingbok:signatures");
const copy = await signatures?.signedPdf({ protocolId });
```

Die Datei beginnt Byte für Byte mit dem veröffentlichten PDF. Bei Signaturen mit Zertifikat stecken sie auch in der Datei (PAdES), verändere sie also nie. Fragst du noch einmal, bekommst du dieselben Bytes, außer die Signaturen sind einfache und der Name einer unterschreibenden Person wurde seitdem entfernt. Fehlt die veröffentlichte Datei oder wurde sie verändert, wirft `signedPdf` einen Fehler.

## Ereignisse

| Ereignis | Wann |
| --- | --- |
| `tingbok:signatures/signatures.requested` | Ein veröffentlichtes Protokoll kann ab jetzt unterschrieben werden. |
| `tingbok:signatures/protocol.signed` | Für die letzte fehlende Rolle wurde unterschrieben. |

Beide enthalten `protocolId` und `typeId` und kommen mindestens einmal an. Die Veröffentlichung kann inzwischen zurückgezogen sein, frag also `statusOf`, bevor du handelst.

```ts
ctx.hooks.after("tingbok:signatures/protocol.signed", async ({ protocolId }) => {
	const signatures = ctx.plugins.get("tingbok:signatures");
	const copy = await signatures?.signedPdf({ protocolId });
	if (copy) await keep(copy.filename, copy.bytes);
});
```
