# ADR 0086: Live updates of open pages

- Status: accepted
- Date: 2026-12-27

## Context

Pages of plugins with changing data asked the server every few seconds; the ballots asked every 3 seconds from each open page. A plugin had no way to tell an open page that something changed. Several instances serve the pages behind a load balancer without sticky sessions, so the instance that makes a change is usually not the one a page is connected to.

The owner chose a second WebSocket beside the one of the collaboration (2026-12-26). The alternatives were server-sent events (one-way, over plain HTTP, reconnected by the browser) and asking on a timer as before.

## Decision

**`/live` is a WebSocket of its own.** Each page that listens to something opens one connection for all its components, with JSON messages. A plugin defines topics with `ctx.live.define`, reports a change with `ctx.live.notify`, and listens with `useLive` in a component.

**A message says only that something changed.** The page asks again through its action, which checks the reader's rights as always. So the channel needs no second check of what a reader may see, and a lost or doubled message does no harm.

**A change is published on the bus in the transaction that makes it**, and each instance tells its own pages. Which pages listen is known only to the instance they are connected to. A page that reconnects says again what it listens to, and counts that as a change. After an interruption of the bus every page is told.

**The plugin decides who may listen.** `allow` runs with the rights of the reader, when they begin and before each message. A visitor who is not signed in reaches only topics marked `public`. A session that ended closes the connection, at the latest at the next heartbeat (30 seconds).

**The checks of the upgrade are shared with the collaboration** (`src/lib/server/ws/`): the origin, the session, the heartbeat, the close codes, and the drain on shutdown.

**Limits** are code constants, as for the collaboration: 60 new connections per minute for a user and 300 for an address without a session, counted in PostgreSQL for all instances; 30 topics and 50 messages per second for a connection; 5 seconds for `allow`; 10 readers checked at once for one change. Pages wait up to a second at random before they ask, so that one change does not bring all requests at the same moment.

**Ballots use it, except for secret votes.** ADR 0079 keeps the time of a single secret vote out of the database and the logs. A message for each vote would show that time to everyone who listens, so an open secret ballot sends none. Its turnout is read every 15 seconds. The opening and closing of a ballot is told to those who read the whole protocol and, in a topic of their own, to each voter. A reader of the public version who is not a voter hears nothing.

## Consequences

- A reverse proxy must pass on WebSockets for `/live` as well. Where it does not, pages that also ask on a timer keep working, only later. The examples in `deploy/` contain the path.
- An anonymous visitor can hold connections open: their number at one time is not limited, only how many are opened per minute. A connection that listens to nothing ends at its next heartbeat. A reverse proxy can limit connections per address.
- Without a header for the client's address (`ADDRESS_HEADER`), all visitors behind a proxy share one limit, as with the other limits per address.
- A change costs one check per reader who listens. A plugin should keep `allow` cheap and use narrow topics, such as one per protocol.
