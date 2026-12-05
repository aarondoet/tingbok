---
"tingbok": minor
---

Added request IDs to the logs. Every response carries an `X-Request-Id` header, and every log line written while a request runs carries the same `requestId`. A caller may send its own ID; other values are replaced. Each log line also names its instance, so the logs of several instances can be told apart.

Added the `/metrics` endpoint, in the Prometheus text format: the version, the uptime, the readiness checks, the job queue, and the number and duration of requests by route. It is off until the new secret `METRICS_TOKEN` is set, and then it answers only requests with `Authorization: Bearer <token>`.

Changed `/readyz` to check the stored-file directory as well: it is not ready when the local directory is missing or this instance may not write to it.

New settings: `INSTANCE_ID` (optional, a stable name for this instance in the logs; each start gets a new random name otherwise) and the secret `METRICS_TOKEN`.

Upgrade: `/readyz` can now answer 503 when the stored-file directory is not writable, so check that the volume is mounted and writable on every instance before rolling out. To scrape the new endpoint, set `METRICS_TOKEN` and send it as a bearer token; each instance reports its own requests, so scrape them all.
