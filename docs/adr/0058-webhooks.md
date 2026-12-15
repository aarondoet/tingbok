# ADR 0058: Webhooks are outbox fan-out with signed, pinned, retried deliveries

- Status: accepted
- Date: 2026-12-15

## Context

Administrators need protocol and agenda events to reach other systems. A receiver is an address an administrator types, so the instance would otherwise reach any host it can see, including its own network. The transactional outbox already makes events durable, and the job queue already retries with backoff. The events must not carry document text, and a receiver must be able to tell a genuine request from a replayed or forged one.

## Decision

- **Events leave through the transactional outbox.** A core event is emitted in the same transaction as its change. The `core:webhooks` handler builds the event's data from metadata and links only, then creates one delivery row, in the same transaction, for each enabled endpoint that subscribes to the event. Plugin events subscribe the same handler by name at startup.
- **Each delivery is a keyed job.** The job's key is the delivery id, so a redelivery or a duplicate enqueue cannot run twice at once. Delivery is at least once; `X-Event-Id` is the same for every endpoint and attempt, so a receiver deduplicates on it.
- **Requests are signed.** `X-Signature` is `sha256=` followed by the HMAC-SHA256, keyed with the endpoint's secret, of the timestamp, a dot and the exact body bytes. `X-Timestamp` is Unix seconds. Receivers refuse a timestamp more than five minutes from their clock.
- **Secrets are sealed.** The server generates the secret, shows it once, and stores it AES-256-GCM encrypted under a key derived from the settings key, with the endpoint id as additional authenticated data. Rotation replaces it.
- **Targets are checked and pinned.** Only `https://` URLs without credentials are accepted. The host is resolved and every address must be public, unless `WEBHOOK_ALLOW_PRIVATE` is set. The request then connects to the checked address with the checked family and no connection pool, so DNS cannot change the destination between the check and the send. Redirects are not followed, the answer is read up to 4 KiB, and the timeout is ten seconds.
- **A veto is final.** `webhook.dispatch` runs before each attempt. A veto stores the delivery as vetoed with the plugin's reason and is not retried.
- **Retries use the queue's policy.** The retry limit is eight, which means nine runs in total, with 30 s base, doubling, capped at one hour. The last run marks a failed delivery dead, and a dead or vetoed delivery can be sent again from the log.
- **The log keeps 90 days.** A daily purge removes deliveries older than that.

## Consequences

- Every event the spec lists is emitted, so the admin can subscribe to protocol creation, status changes, publication, deletion, agenda locks, attachments and plugin enablement.
- The payloads carry no document text and no internal titles. A protocol's label is its meeting type's name and date, which the public pages already show.
- A receiver must answer within ten seconds and must not follow the URL it was given; a receiver behind a redirect must be configured with its final address.
- Deliveries are stored with their payloads, so the log is a second copy of event metadata for 90 days.
- The private-address switch lifts only the private-address check; `http://` stays refused.

Related: [ADR 0057](0057-api-writes.md) (the other outbound-facing write path), `docs/en/webhooks.md` (the administrator and receiver guide).
