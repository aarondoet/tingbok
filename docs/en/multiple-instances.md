---
title: Running multiple instances
order: 70
audience: admin
---

# Running multiple instances

Any number of identical instances can serve the same Tingbok. If one stops, the others carry on, and upgrades need no downtime. This page is for the people who operate the servers; the README of the project describes all settings.

## How it works

The instances share one PostgreSQL database and one file storage, and keep nothing important to themselves. A load balancer in front hands each request to any of them. It needs no sticky sessions, and two people can write in the same protocol while connected to different instances.

## What you need

- **One database** that every instance can reach.
- **One file storage** for attachments and PDFs: a directory that every instance mounts, or an S3-compatible bucket. Use the same setting everywhere.
- **The same configuration on every instance**, including the secrets and the time zone `TZ`. With different time zones, reminders and rules would run at different times.
- **The same version and the same plugins**, that is, the same image.
- **A load balancer** that passes on WebSocket connections, for `/collab/` (writing together) and `/live` (pages that update by themselves).

## Setting it up

The project has an example with two instances behind a proxy, `docker-compose.replicas.yml`:

```sh
docker compose -f docker-compose.replicas.yml up -d
```

Point the health check of the load balancer at `/readyz`. It answers 200 when the instance can take requests, and 503 with the reason when it cannot. `/healthz` only says that the process is alive. Each instance updates the database by itself when it starts, one after the other.

## Database connections

Keep the sum below `max_connections` of the database server. Each instance opens:

| For | Connections |
| --- | --- |
| The app | up to `DB_POOL_MAX` (10 by default) |
| Background jobs | up to 4 |
| Messages between instances | 1 |
| Each enabled plugin | up to `PLUGIN_DB_POOL_MAX` (2 by default) |

An example: three instances with nine plugins and the default values open at most 3 × (10 + 4 + 1 + 9 × 2) = 99 connections. While an instance starts, it needs one more for a moment.

## A connection pooler in front of the database

The instances tell each other about changes with PostgreSQL's `LISTEN` and `NOTIFY`. That does not work through a pooler in transaction mode, such as PgBouncer. Set `DB_BUS_HOST` and `DB_BUS_PORT` to the database itself in that case; everything else may go through the pooler.

## Background jobs

Reminders, mail, webhooks and other background work are in the database, and any instance takes them on. Each job is taken on by one instance. If that instance stops in the middle, another one repeats the job. You can split the work:

- `WORKER_ONLY=1`: this instance only does background work and serves no pages.
- `WORKER_DISABLED=1`: this instance only serves pages. At least one other instance must do the background work.

## Upgrading without downtime

Replace the instances one at a time. The first new one updates the database, and the old ones keep working meanwhile. Read the release notes before: if you have to do something, it says so under *Upgrade*. An old instance that no longer fits the database reports that it is not ready on `/readyz`.

When an instance is stopped, it finishes the requests and jobs it has begun, for up to 30 seconds. People who are writing are connected to another instance by themselves; nothing they typed is lost.

## If something goes wrong

| You see | Look at |
| --- | --- |
| Changes by others appear only after some seconds | `bus` in `/readyz`. The instances cannot hear each other; check `DB_BUS_HOST` and the pooler. |
| Images or PDFs are missing now and then | The file storage. One instance uses another directory or bucket. |
| The database refuses connections | The sum in the table above. |
| `/readyz` answers 503 | The check it names: the database, its schema, the jobs, the storage or the bus. |
