# ADR 0064: Batched reconciliation of calendar events

- Status: accepted (decision 5 added 2026-12-24)
- Date: 2026-12-19

## Context

A plugin writes a calendar event with `upsertEvent` (a meeting's protocol, a todo's deadline). Its audience decides who receives it. For the audience `everyone` (the default for a meeting type: everyone who can read the type), the reconciliation expanded the audience to every user and computed each user's target calendar, queued one task per target, and did all of this in the transaction of the write. The write runs in the meetings plugin's `after` hooks, and under six parallel workers those hooks exceeded the five-second hook timeout (TODO 3.1). The cost grows with the number of users, and the whole fan-out held one transaction and one lock on the event.

## Decision

1. **The write only stores the source row and queues a batch.** `upsertSource` and `removeSource` write the row and record an outbox point (`source.reconcile`) in their transaction; its after handler queues the `reconcile` job. The key holds a fresh change token, so a later change is never deduplicated against an earlier chain.
2. **A batch reconciles one page of users.** For an `everyone` audience a batch takes `RECONCILE_BATCH` (200) users from the user list after the cursor, queues the puts of their targets, removes the links of their calendars that should no longer hold the event, and queues the next page in the same transaction. The shared calendar is handled in the first batch. Any other audience is one batch over its listed users and group members.
3. **Targets are computed per user.** A user's target depends only on that user's kind setting and calendars (and the shared calendar, once per event), so a page can be reconciled on its own. The lock on the source key still serialises the batches of one event.
4. **A batch reads the row when it runs.** A chain may run after a newer change has been written; it then writes the latest audience, which is idempotent with the newer chain.
5. **A resync queues its batches directly, one waiting per event.** A resync (a new user, a changed group, a changed setting, **Resync all**) changes no event, so it records no outbox point: it queues the first `reconcile` job of each matching event under the key `reconcile:<event>:resync`. The queue drops a second one while the first still waits, which loses nothing because of decision 4; one that is already running does not block the next. The resyncs after a new user or a changed group have fixed keys for the same reason. Before this, every new user wrote one outbox event per `everyone` event; in one end-to-end run 40 events caused 3,477 of them, and the events of all other plugins waited over a minute behind them.

## Consequences

- The hook's transaction is small and constant in size. A large fan-out is a chain of jobs, each with its own transaction; the job queue retries a batch that fails.
- Events reach their calendars a little later than before (after the job runs, not in the write's transaction). The push jobs were already asynchronous.
- A batch can run more than once (at-least-once delivery). Each run reads the current row, and a repeated put bumps the task version, so the push job for the older version is superseded. Multi-instance behaviour is covered by `calendar.everyone.integration.test.ts`, which alternates and repeats batches across two instances on one database.
- A user deleted in the middle of a chain keeps the links of its calendars until the account is removed (the account's cascade). Explicit audiences are reconciled in one batch, so their links are always swept.
