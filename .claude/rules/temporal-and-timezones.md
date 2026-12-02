# Temporal and time zones

- **Temporal everywhere.** Never `Date`, `moment` or `dayjs` (lint rule). Only `src/lib/time/interop.ts` may touch `Date`, to convert at library boundaries.
- Core code imports `Temporal` from `#lib/time/temporal.ts`; plugins from the SDK's time accessor. Both are native when available, with `temporal-polyfill` as the fallback.
- **Database mapping** through custom Drizzle column types: `timestamptz` ↔ `Temporal.Instant`, `date` ↔ `Temporal.PlainDate`, `timestamp` ↔ `Temporal.PlainDateTime`. The connection's session time zone is UTC. Column parsers accept both text formats PostgreSQL produces (top-level `2026-12-24 18:30:00+00` and the JSON form inside relations `2026-12-24T18:30:00+00:00`).
- Temporal values cross remote functions through the `transport` hook in `src/hooks.ts`. Valibot codecs (`vPlainDate`, `vPlainDateTime`, `vInstant`, `vDuration`) live in `#lib/time/valibot.ts`; form fields are strings and need them.
- **Time zones come only from `getTimezone(ctx)`** in `#lib/time/timezone.ts`. Plugins may return a zone per protocol, type or user through the `time.timezone` resolve hook; the fallback is the instance zone (`TZ`, validated at startup, or the system zone). Nothing else reads `process.env.TZ` (lint rule). The client never resolves zones: the server includes the resolved `timeZone` in DTOs.
- **Wall-clock values stay wall-clock.** Meeting dates and times are `PlainDate`/`PlainDateTime`; instants are derived on demand (job scheduling, ICS, mail) with the resolved zone.
- **Tests are deterministic:** inject the clock (`() => Temporal.Instant`) and use `FakeClock` from `tests/helpers/clock.ts`. Cover DST transitions (e.g. Europe/Berlin on the last Sunday of March and October) for anything that schedules or converts.
