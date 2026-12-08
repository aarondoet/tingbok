---
date: 2026-07-21 08:30
title: "Incident review: server outage"
location: Video call
chair: "@tobias"
attendees: [tobias, ute, vera, wolf]
---

## Summary

The order service was down for 47 minutes on 17 July. The cause was an expired certificate on the load balancer.

## Timeline

- 06:12 certificate expired, first alerts were ignored
- 06:58 on-call engineer paged
- 07:39 certificate renewed and traffic restored

## Root cause

The renewal job had been disabled during a migration and never re-enabled. See [[T-210]] for the follow-up.

## Actions

```motion
---
id: M-12
status: accepted
votes: 4/0/0
tags: [operations]
---
Certificate expiry alerts go to the on-call channel with a 30-day warning.
```

- [ ] Re-enable the renewal job and add an alert test {#T-210 due=2026-07-24 assignees=ute}
- [ ] Write the runbook for the load balancer {#T-211 due=2026-08-01 assignees=vera}
- [x] Post the summary to the status page {#T-212}

## Open questions

Wolf asked whether a second load balancer would help. The team will estimate the cost next week.
