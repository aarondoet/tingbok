---
title: Webhooks
order: 50
audience: admin
---

# Webhooks

A webhook sends a signed message to an address you configure whenever something happens in Tingbok, such as a protocol being published or an agenda being locked. Administrators with the webhook permission manage them under **Webhooks** in the administration area. To post readable messages in the channels of a chat, use the official plugin **Chat** instead.

## Adding an endpoint

Enter an address that starts with `https://`. Tick the events the endpoint should receive. The switch **Send events to this endpoint** is on for a new endpoint, so it starts sending right away; untick it to add the endpoint without sending anything yet, and tick it again later to start. When you add the endpoint, the page shows its **secret** once. Copy it now: it is not shown again. If you lose it, replace the secret; receivers then need the new one.

Addresses in private networks, on the loopback interface or in link-local ranges are refused by default, so a typed address cannot reach the instance's own network. An operator can allow named hosts with `WEBHOOK_ALLOW_PRIVATE`, for example `WEBHOOK_ALLOW_PRIVATE=receiver.lan,*.internal.example`, or every private address with `WEBHOOK_ALLOW_PRIVATE=*`. Plain `http://` addresses are refused unless the operator names the host with an `http://` entry, for example `WEBHOOK_ALLOW_PRIVATE=http://receiver.lan`: plain HTTP sends the body and the signature unencrypted.

## Events

| Event | When it is sent |
| --- | --- |
| `protocol.created` | A protocol is created. |
| `protocol.status-changed` | A protocol moves to another status (for example from draft to published). |
| `protocol.published` | A protocol is published. |
| `protocol.unpublished` | A published protocol is unpublished. |
| `protocol.deleted` | A protocol is deleted. |
| `agenda.locked` | An agenda is locked. |
| `attachment.added` | An attachment is uploaded to a protocol. |
| `plugin.enabled` | A plugin is enabled. |

Plugins can add their own events; they are listed with the core events when they are enabled.

Event data carries metadata and links only: ids, the meeting type's name with the date as a label, the date, an absolute link to the protocol and the change itself. Document text and internal titles are never sent.

## What a receiver gets

Each event is a `POST` with a JSON body `{ "id", "type", "at", "data" }` and these headers:

- `X-Event-Id`: the same for every endpoint and every attempt. Deduplicate on it.
- `X-Timestamp`: the time of the attempt, in Unix seconds.
- `X-Signature`: `sha256=` followed by the HMAC-SHA256, with the endpoint's secret, of the timestamp, a dot and the exact body bytes.

A receiver should recompute the signature, compare it in constant time, and refuse a timestamp more than five minutes away from its own clock. The receiver must answer with a status from 200 to 299 within ten seconds; anything else counts as a failed attempt.

## Deliveries and retries

A failed delivery is tried again up to eight times, with growing pauses of up to an hour, so it is attempted nine times in total. After the last attempt the delivery is marked **Failed**. The delivery log of each endpoint shows the newest deliveries with their state, number of attempts, the receiver's last answer and last error. A failed or vetoed delivery can be sent again from the log. A delivery stays in the log for 90 days.

A delivery is marked **Vetoed** when an installed plugin refuses to send it; it is not retried.

## Disabling and deleting

Switching an endpoint off stops new events, but deliveries already waiting are still attempted. Deleting an endpoint removes its delivery log; events already waiting for it are dropped.
