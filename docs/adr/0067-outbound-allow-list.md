# ADR 0067: Outbound allow-list for private addresses and plain HTTP

- Status: accepted
- Date: 2026-12-21

## Context

Outgoing requests to user-chosen addresses (webhook endpoints, the CalDAV servers of calendar accounts, the printers' IPP servers, and any request a plugin makes through `ctx.http`) are checked by the SSRF guard. The guard refuses every address that is not public, and refuses plain `http://` for everything. Two switches, `WEBHOOK_ALLOW_PRIVATE` and `CALDAV_ALLOW_PRIVATE`, lift only the private-address block, and each is all or nothing: an operator who needs one calendar server on the local network must allow every private address of the instance. The same switch that the CalDAV name suggests governs every plugin's requests.

Some operators run a calendar or webhook receiver on their own network, sometimes one that only speaks plain HTTP. They need to name those hosts, and nothing else, and they need that choice to be visible in the configuration.

Plain HTTP sends credentials in clear (a CalDAV account's password is sent as basic authentication), so it must never be a global default.

Verified in the code: the pinned request (`fetchPinned`, `postPinned`) connects to the address the check approved, with `node:https` only, and the plugin host gives every plugin the same `ctx.http`.

## Decision

- **The variables take a list.** `WEBHOOK_ALLOW_PRIVATE`, `CALDAV_ALLOW_PRIVATE` and `PRINTER_ALLOW_PRIVATE` each accept one of:
  - unset or empty: nothing is allowed (the default);
  - `*`: every private address;
  - a comma-separated list of entries, where an entry is a host written as `[http://|https://]host[:port]`.
  The values `0`, `1`, `true` and `false` are not switches: they are host names like any other. A bare number is an IPv4 shorthand to the URL parser (`1` is read as `0.0.0.1`), so `0` and `1` are refused as host entries; a host with such a name must be written in a dotted form.
- **A host entry names a host.** `mycalendar1` allows private addresses of that host over `https://`. `mycalendar1:8443` restricts the entry to that port. `*.example.com` matches every subdomain of `example.com` and not `example.com` itself. An IP literal is written as is, and an IPv6 literal in brackets (`[fd00::5]:8443`). A host entry with no port matches any port.
- **Plain HTTP is granted per host.** `http://mycalendar1` allows `http://` and `https://` requests to that host. A bare host allows `https://` only. Plain HTTP is never allowed by a `*` entry.
- **`http://*` allows plain HTTP to every host.** It does not allow private addresses by itself: a private host still needs a host entry or `*`.
- **Printers have their own list.** `PRINTER_ALLOW_PRIVATE` governs the printers' requests (`builtin:printer`); every other plugin's requests use `CALDAV_ALLOW_PRIVATE`. *Amended by ADR 0068: each plugin names its own allow-list variable, and only the calendar uses `CALDAV_ALLOW_PRIVATE`.* A printer's `ipp://` address is sent over plain HTTP, so it needs an `http://` entry, and `ipps://` needs a host entry only.
- **The two rules are independent.** A host that is named (by any entry) may resolve to private addresses. A plain-HTTP request needs the host to be named by an `http://` entry or to be covered by `http://*`. A host that is not named may still be public and reached over `https://`, as before.
- **The list is read once at startup.** `src/lib/server/http/outbound-policy.ts` parses and validates it (`src/env.ts` lists every problem, and the process refuses to start). The parsed policy replaces the boolean `allowPrivate` in the webhook and plugin request paths.
- **Every outgoing request is checked against the same policy.** Webhook endpoints (`resolveWebhookTarget`, now `resolveOutboundTarget`) and each plugin's `ctx.http.fetch` (`pluginOutboundHttp`) use the same functions. Plugins get the policy through `ctx.http`; they cannot widen it. Only the operator's environment variables decide.
- **The pinning is unchanged.** A request to an approved target connects to the checked address with the checked family, through `node:https` for `https://` and `node:http` for `http://`. Redirects are never followed, the body is capped, and the timeout is unchanged.
- **The defaults stay strict.** Without a list, the instance refuses plain HTTP everywhere and refuses private addresses, as before. This amends the decisions of 2026-12-15 that refused plain HTTP for webhook endpoints and CalDAV account URLs.

## Consequences

- Operators can allow exactly the hosts they run, with one line per host, and see the choice in the environment file.
- A CalDAV server reached over plain HTTP sends its password unencrypted. The admin documentation says so next to the variable, and recommends `https://` wherever the server supports it.
- The list is operator-only, so a plugin cannot open a host on its own. A later plugin-declared allowance would be a plugin contract change and needs its own decision.
- `*` allows every private address. A list that contains `*` never needs a host entry for private hosts.
- No instance is running yet, so the value `*` is the only switch for every private address, and no earlier value needs to keep its meaning. The unreleased changelog entries use `*`.
- Host matching is by name, not by resolved address. A named host that resolves to a private address is allowed; an unnamed one that resolves to a private address is refused. Operators who need address-based rules must use IP literals as the entries.
- Changing the list needs a restart, as for every other setting in `src/env.ts`.
- Webhook endpoints and calendar accounts take `http://` addresses only when the list names them; the admin forms show the refusal reason `not-https` as before.
