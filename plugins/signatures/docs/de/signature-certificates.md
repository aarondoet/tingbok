---
title: Signaturen mit Zertifikat einrichten
order: 65
audience: admin
---

# Signaturen mit Zertifikat einrichten

Bei **fortgeschrittenen elektronischen Signaturen** stecken die Signaturen des Plugins **Unterschriften** im PDF selbst. Diese Seite richtet sich an den Betrieb eines Tingbok. Er muss vorher zwei Dinge einrichten: eine eigene Zertifizierungsstelle und einen Zeitstempeldienst.

## So funktioniert es

Wer unterschreibt, hat sich gerade noch einmal bei eurem Identitätsanbieter angemeldet. Der Browser erzeugt dann einen Schlüssel nur für diese eine Unterschrift. Tingbok bescheinigt mit einem Zertifikat, das 10 Minuten gilt, dass der Schlüssel zu dieser Person gehört. Der Browser signiert das PDF, ein Zeitstempeldienst bestätigt den Zeitpunkt, und der Schlüssel wird weggeworfen.

So muss niemand einen Schlüssel aufbewahren, und wenn jemand geht, gibt es nichts zu sperren. Schützen musst du den Schlüssel der Zertifizierungsstelle.

**Das ergibt fortgeschrittene Signaturen, keine qualifizierten.** Dafür braucht es einen Vertrauensdiensteanbieter unter staatlicher Aufsicht. Die Signaturen hängen außerdem von eurem Tingbok ab: Der Server entscheidet, wem er ein Zertifikat ausstellt, und der Code, der im Browser signiert, kommt von ihm.

## 1. Die Zertifizierungsstelle anlegen

Du brauchst OpenSSL 3 und einen Rechner, dem du vertraust, am besten einen ohne Netz. Setze den Namen eurer Organisation statt `Example Club` ein:

```sh
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -aes256 -out root.key
openssl req -x509 -new -key root.key -days 3650 -subj "/CN=Example Club Root" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:1" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" -out root.pem
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out issuing.key
openssl req -x509 -new -key issuing.key -CA root.pem -CAkey root.key -days 1095 \
  -subj "/CN=Example Club Signatures" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" -out issuing.pem
cat issuing.key issuing.pem root.pem > signatures-ca.pem
```

Der erste Befehl fragt nach einem Passwort für den Stammschlüssel. Es gibt jetzt zwei Zertifikate:

- **Das Stammzertifikat** gilt 10 Jahre. Alle, die eure Signaturen prüfen, müssen ihm vertrauen. Bewahre `root.key` ohne Netz auf, zum Beispiel auf zwei USB-Sticks an verschiedenen Orten, und lege ihn nie auf den Server.
- **Das ausstellende Zertifikat** gilt 3 Jahre und bescheinigt, wer unterschreibt. Nur sein Schlüssel kommt mit `signatures-ca.pem` zu Tingbok.

Hat eure Organisation eine Zertifizierungsstelle, lass sie stattdessen das zweite Zertifikat ausstellen. Der Schlüssel muss P-256, P-384 oder RSA mit mindestens 2048 Bit sein und darf kein Passwort haben. Die Datei enthält den privaten Schlüssel, dann sein Zertifikat, dann jedes Zertifikat darüber bis zum Stammzertifikat.

## 2. Einen Zeitstempeldienst wählen

Ein Zeitstempel beweist, dass eine Signatur entstand, solange ihr Zertifikat galt. Er muss von jemand anderem kommen, damit niemand sagen kann, ihr hättet die Uhr verstellt. Tingbok arbeitet mit jedem Dienst, der RFC 3161 folgt. Es schickt nur eine Prüfsumme der Signatur, nie die Datei oder einen Namen.

Manche Zertifikatsanbieter haben öffentliche Dienste. Lies zuerst ihre Bedingungen, und schließe lieber einen Vertrag, wenn euch die Signaturen wichtig sind. Solange der Dienst nicht antwortet, kann auf dieser Stufe niemand unterschreiben. Dasselbe gilt, wenn seine Uhr und die Uhr eures Servers mehr als eine Minute auseinanderliegen.

## 3. Beides Tingbok geben

| Variable | Bedeutung |
| --- | --- |
| `SIGNATURES_CA` | Geheim. Der Inhalt von `signatures-ca.pem`. Wie jedes Geheimnis kann er auch in einer Datei stehen, die `SIGNATURES_CA_FILE` nennt, oder in einem Docker- oder Kubernetes-Secret mit dem Namen `signatures_ca`. |
| `SIGNATURES_TIMESTAMP_URL` | Die Adresse des Zeitstempeldienstes. |
| `SIGNATURES_TIMESTAMP_AUTHORIZATION` | Geheim, optional. Was Tingbok im Header `Authorization` mitschickt, zum Beispiel `Bearer …`. |
| `SIGNATURES_ALLOW_PRIVATE` | Optional. Hosts, die eine private Adresse haben dürfen, mit Kommas getrennt. Steht `http://` davor, darf ein Host auch ohne Verschlüsselung aufgerufen werden. |

Tingbok ruft nur öffentliche Adressen mit `https://` auf. Viele Zeitstempeldienste nutzen `http://`. Das ist hier sicher, weil die Zeitstempel selbst signiert sind. Nenne einen solchen Host in der letzten Variablen. Nenne dort auch die Hosts seiner Sperrlisten, wenn sie `http://` nutzen. Das Log nennt jede Liste, die nicht abgerufen werden konnte. Ohne diese Listen sind die Signaturen gültig, aber die Zeitstempel lassen sich nach vielen Jahren schwerer prüfen. Zum Beispiel:

```sh
SIGNATURES_CA_FILE=/run/secrets/signatures_ca
SIGNATURES_TIMESTAMP_URL=http://time.example.org
SIGNATURES_ALLOW_PRIVATE=http://time.example.org,http://lists.example.org
```

Starte Tingbok neu. Die fortgeschrittene Stufe steht jetzt in den Einstellungen einer Sitzungsart zur Wahl. Dort steht auch, bis wann das ausstellende Zertifikat gilt. Unterschreibe ein Testprotokoll und prüfe das unterschriebene PDF, bevor ihr euch darauf verlasst.

## 4. Das Stammzertifikat weitergeben

Ein PDF-Programm vertraut euren Signaturen erst, wenn es `root.pem` kennt. Alle können es bei den Unterschriften eines Protokolls herunterladen. Besser gibst du es direkt weiter oder installierst es auf den Rechnern eurer Organisation. In Adobe Acrobat Reader gehört es unter **Einstellungen → Unterschriften → Identitäten und vertrauenswürdige Zertifikate** und muss dort für Unterschriften als vertrauenswürdig gelten.

## Das ausstellende Zertifikat ersetzen

Mach das, bevor es abläuft. Erzeuge mit den letzten drei Befehlen und demselben Stammzertifikat einen neuen Schlüssel und ein neues Zertifikat, gib Tingbok die neue Datei und starte es neu. Ältere Signaturen bleiben gültig, denn jedes PDF enthält seine Zertifikate und Zeitstempel. Bei einem neuen Stammzertifikat halte das alte für alle bereit, die ältere Dateien prüfen.

Wer den ausstellenden Schlüssel in die Hände bekommt, kann in jedem Namen unterschreiben. Ersetze ihn dann sofort. Lege auch ein neues Stammzertifikat an, sag allen, dass sie dem alten nicht mehr vertrauen sollen, und veröffentliche die betroffenen Protokolle neu, damit sie neu unterschrieben werden.

## Grenzen

- Die Seite über die Unterschriften zeigt Namen in lateinischer, griechischer und kyrillischer Schrift. Andere Zeichen erscheinen als �. Das Zertifikat im PDF enthält den Namen, wie er ist.
- Ein unterschriebenes PDF behält die Namen derer, die unterschrieben haben, auch wenn ihre Daten in Tingbok gelöscht werden. Siehe [Unterschriften](signatures.md).
