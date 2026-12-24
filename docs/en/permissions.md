---
title: Permissions
order: 20
audience: admin
---

# Permissions

What someone may do in Tingbok follows from two things only: the groups your organisation's sign-in sends for them, and the access lists of the meeting types. There are no roles, no rights for single people and no groups of Tingbok's own.

## Administrators

The members of one group, set by the operator in `OIDC_ADMIN_GROUP`, are administrators. They may do everything, including reading all internal parts.

## Levels of a meeting type

Each meeting type has four lists of groups. A person has the highest level that one of their groups is in, and every level includes the lower ones.

| | Public | Internal | Editorial | Manage |
| --- | --- | --- | --- | --- |
| Read protocols (public version) | yes | yes | yes | yes |
| Read internal parts, history, authorship and internal attachments | no | yes | yes | yes |
| Create and edit protocols, upload attachments, restore versions | no | no | yes | yes |
| Publish, choose whether search engines may list a protocol | no | no | yes | yes |
| Change the meeting type's settings | no | no | no | yes |
| Unpublish or delete a protocol, change a locked agenda | no | no | no | yes |

If the public list is empty, everyone who is signed in has the public level. Whoever may edit may also read internal parts: people write in the same text, so it cannot be shared in pieces.

## For administrators only

Creating and deleting meeting types, their access lists, plugins, API keys, webhooks, the data export, PDF templates, the limits for attachments, the settings for search engines, the audit log and the permissions page.

## Without signing in

Visitors see the public pages of published protocols, if the meeting type allows reading without signing in, and this documentation. The documentation names the plugins that are enabled here.

## Plugins

Plugins bring permissions of their own, such as managing people or printing, each with a rule that the plugin sets. Their guides describe them.

## API keys

An API key has no groups. It may do exactly what was ticked when it was created, on every meeting type. See [API keys](api-keys.md).

## Checking it on your instance

**Administration > Permissions** lists every permission of this instance with its rule and what it includes, and the groups that sign-ins have sent so far. It only shows; the rules come from the code, and access is set in the lists of the meeting types.

When someone cannot see something:

1. Look for the group under **Permissions**. If it is missing, no sign-in has sent it yet.
2. Compare its spelling with the access list. `Board` and `board` are two groups.
3. Ask the person to sign in again, if their groups have just changed. Tingbok also refreshes them by itself, within about five minutes by default while they use the app.
4. If someone has no groups at all, the sign-in does not send them. The operator checks the settings of the identity provider.
