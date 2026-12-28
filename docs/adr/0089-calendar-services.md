# ADR 0089: Calendar services of other plugins

- Status: accepted
- Date: 2026-12-28
- Amends: the decision of 2026-12-15 that CalDAV is the only calendar protocol

## Context

The calendar plugin spoke CalDAV and nothing else. Its accounts had columns for a server address, a user name and a password, and its code for reading and writing used the CalDAV client directly. A plugin for another service, such as the web API of a large calendar provider, would have had to build accounts, settings, the copy of the events, retries and the choice of what goes where once more, and "My upcoming" and the calendar blocks would not have known its events.

Large providers accept no password for this. They send people to a page of their own and back (OAuth), and what the app then holds runs out after an hour and has to be renewed.

## Decision

**A calendar service is a provider** (`registerProvider`): the calendars of an account, the changes of a calendar since a cursor, and writing and removing one event. CalDAV is the first provider and uses the same interface. The calendar plugin keeps everything around it: accounts, the copy of the events, source events, links, retries and the flag of an overwritten change.

**Events go both ways in two forms.** A provider is given each event as iCalendar text and as fields, and reports events in either form, so a service with an API of its own needs no iCalendar parser.

**An account is stored as fields.** `values` holds what may be shown, `secrets` holds each secret sealed (`ctx.secrets`). A provider declares its fields, a page to sign in at, or both. The migration moves the CalDAV accounts into this form; their sealed passwords stay as they are.

**The app keeps the state of a sign-in, on any instance.** The person leaves with a random `state`. The database holds only its hash, who left, and the rest sealed. The way back works once, within an hour and for the same person; otherwise somebody could connect their account to another person's calendar. All providers share one return address, which an operator registers with the service once.

**A secret that ran out is renewed under the lock of the account's row** (`account.renew`). Of several instances that notice it at the same time one asks the service, and the others take its answer. Many services accept each renewal token only once, so two renewals at once would lock the app out.

**There is no fallback.** While the plugin of a service is off, its accounts stay, nothing is read or written, and pushes stay due. When it is switched on again, they are written.

Alternatives that were rejected:

- *One table of accounts for each provider*: the lists, the export of a person's data and the deletion of a user would have to know all of them.
- *Tokens in the settings of the provider's plugin*: they belong to a person's account and must go with it, and the lock would have to be built by each plugin.
- *Letting each provider have a return address of its own*: every plugin would have to get the checks of the way back right.

## Consequences

- A renewal within a user's action that is refused afterwards is undone with it. A service that no longer accepts the old token then needs a new sign-in. Jobs, which do nearly all reading and writing, are not affected.
- A provider is trusted code and sees the secrets of the accounts at its service.
- The export of a person's data names the service of each account and the fields that are no secrets (schema version 2 of `builtin:calendar/accounts`).
- Attendees and recurring events extend the same interface later.
