# ADR 0054: Plugins ask the policy whether an actor may do something

- Status: accepted
- Date: 2026-12-14

## Context

A plugin action runs for a user, a token, an anonymous visitor, or the system. Until now a plugin could only check its own permission through `ctx.permissions.can(permission)` and `require(permission)`, which see the calling context but cannot check another actor. The printer plugin needs two things that this cannot express:

- A printer that only some groups may use (`allowedGroups`). The check must ask whether the actor is in one of the groups. The plugin must not read a user's SSO groups: the rule that code never inspects group names (lint rule `tingbok/no-group-checks`) and the policy's ownership of group membership both forbid that.
- The library API other plugins call (`printDocument`, `listPrinters`, `canPrint`). These take the actor from the caller, not from the current request, so the check must accept an actor argument.

The policy already decides `can(actor, permission)`, and the group test already exists in the policy (`hasGroup`, `isAdmin`). What was missing is a way for a plugin to name an actor and a group list and receive the policy's answer.

## Decision

- The SDK's server context gains `permissions.allows(actor, permission, options?)`, returning `Promise<boolean>`. `actor` is `{ kind: "user" | "token" | "system" | "anonymous", id?: string }`. `options.groups` is an optional list of group names, given as data.
- The host implements it in `src/lib/server/permissions/plugin-check.ts`:
  - An anonymous or system actor maps to the policy's actor of that kind.
  - A user needs an id. Its current groups come from the groups service; an account that has ended is refused.
  - A token, and a user without an id, is refused.
  - When `groups` is given and not empty, the actor must be an admin or hold one of the groups, except the system actor. Only then does the policy's `can(actor, permission)` decide.
- A plugin gets the answer, never the groups. The group names are data the plugin holds (from its settings), and the policy performs the test.
- The contract is fail closed. Without the host service, `allows` returns `false`. The testkit implements the same rules with a `userGroups` option, so plugin tests exercise the same logic.
- This is a public SDK addition. It is part of the SDK's API snapshot for the plugins that use it and ships in the `tingbok` minor release through its changeset.

## Consequences

- Plugins can restrict a feature to groups without knowing how groups are stored. The lint rule `no-group-checks` still applies to plugin code, so a plugin that reads group names directly is refused.
- A printer's `allowedGroups` are checked on every `print`, `printAgain`, `printers` and library call. An admin is always allowed.
- A check that should hold for a user's current groups must not be cached in the plugin. Groups change through the normal flow, and the host reads them on each call.
- Each new group-restricted feature must add a test that a non-member is refused and that an admin is allowed (the printer's integration tests do this).
- The SDK surface is a commitment: changing the actor shape or the meaning of `groups` is a major change for plugins.

Related: [ADR 0036](0036-plugin-database-isolation.md) (the plugin boundary, which keeps plugins from reading core data directly).
