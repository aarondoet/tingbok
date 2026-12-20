---
title: API keys
order: 40
audience: admin
---

# API keys

An API key lets an integration call Tingbok without a person signed in. Keys belong to no user: an administrator creates each one, chooses what it may do, and can revoke it.

## Create a key

1. Open **Administration > API keys**. You need the administrator's permission to manage keys.
2. Enter a name that tells the integration apart from the others, such as "Printer kiosk".
3. Tick the permissions the key needs. A key holds each of them on every meeting type. The permissions that manage keys cannot be given to a key.
4. Choose an expiry: never, 30, 90 or 365 days, or a date. A date is the last day the key works, in the instance's time zone.
5. Create the key. **The secret is shown once.** Copy it now; the list keeps only its first characters, so a lost secret cannot be recovered and must be replaced by a new key.

## Use a key

Send the secret as a bearer token: `Authorization: Bearer <secret>`. A key is accepted by the [REST API](rest-api.md) and by the plugin routes that take a token; the guides of the plugins name those. A request with a missing, unknown, revoked or expired key is refused with status 401.

## Limits

A key may make 120 requests a minute, counted together on every instance. A request over that limit is answered with status 429 and a `Retry-After` header giving the seconds until the minute ends. Other keys are not affected. Refused requests are not recorded as uses.

## Revoke a key

Revoke a key in the list when it is no longer needed or may have leaked. Revocation takes effect on every instance at once and cannot be undone; create a new key instead.

## What is recorded

Creating and revoking a key are recorded in the audit log, with the key's name and permissions. Every request that uses a key is recorded as well (`core:token.used`), with the key's id and the request's address. The list shows when each key was last used.

## Not yet available

- Keys owned by a user (they would take that user's permissions).
- A limit that admins can change.
