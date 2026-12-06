# ADR 0028: Expose a user-locale lookup through the SDK auth contract

- Status: accepted
- Date: 2026-12-06

## Context

User-addressed output such as mail and background jobs must use the recipient's saved language, rather than a request locale. The user table has a required `locale` field, and a host-side lookup can read it for any instance. The plugin SDK currently has no authentication API or plugin context, so there is nowhere to wire a `ctx.auth` value yet. Introducing a context here would create plugin-runtime architecture before that runtime exists; deferring the API would leave callers without a stable contract.

## Decision

The SDK exports an `Auth` interface from `@tingbok/plugin-sdk/auth` with `localeOf(userId: string): Promise<string>`. The host implements the lookup against the shared user table. When the plugin context is introduced, it will provide this implementation as `ctx.auth`; the SDK itself does not import host database code or construct a context.

## Consequences

- Plugins and future mail/job code have a stable, asynchronous API for obtaining the user's saved locale.
- All instances read the authoritative value from PostgreSQL; no locale state is cached in a process.
- The plugin runtime remains responsible for injecting the host implementation when it is added.
- The lookup rejects when the user ID does not exist, rather than inventing a default locale for a missing recipient.
