# ADR 0037: Plugin settings: storage, secrets and the settings form

- Status: accepted
- Date: 2026-12-06

## Context

A plugin declares its settings as Valibot object schemas, one per scope: `global` (set by administrators), `user` (each user) and `meetingType` (each meeting type). The host stores the values, validates them on every read and write, renders a form from the schema, and keeps secret values (a mail password, a calendar account password, an API token) encrypted and away from browsers. Changes must reach every instance at once, and a change must leave the value, its audit entry and its outbox event together or not at all.

The specification names two places for the values: a `plugin_setting (plugin_id, scope, scope_id, value jsonb)` table, and a `plugin_config` column on `meeting_type` for the meeting-type scope. The owner chose the column for meeting types, so each type keeps its own settings in its row and deleting a type removes them. Global and user values need the table, because they have no row of their own.

The specification fixes the outline of the secrets: AES-256-GCM with the key from `SETTINGS_ENCRYPTION_KEY`, stored as text, write-only, and redacted from the audit log. Valibot's JSON Schema converter keeps only `title`, `description` and `examples`, so the form needs its own walker over the schema, reading the `secret` and `widget` metadata.

## Decision

**Storage.** Global and user values are rows of `plugin_setting` (`plugin_id`, `scope`, `scope_id`, `value`, `updated_at`). The global scope has the empty `scope_id`; a user's scope has the user's id. The primary key is the three columns. A check constraint ties the scope to its id and the plugin id to its shape. `value` is null while nothing is stored. Meeting-type values are the entry of the plugin's id in `meeting_type.plugin_config` (an object of plugin ids), with the default `{}`. A write locks the row (`SELECT … FOR UPDATE`) for the rest of its transaction, so concurrent writes to different fields of one scope both survive.

**Secrets.** A secret is a text field of the schema, marked `v.metadata({ secret: true })`. Its value is sealed as `v1:<iv>:<tag>:<ciphertext>` (base64url parts) with AES-256-GCM, a fresh random 12-byte IV and the associated data `<plugin id>|<scope>|<scope id>|<field path>`. A sealed value therefore opens only in the place it was written. A key of any other length is refused. Only the server decrypts; `get()` returns the plain values to server code, and `view()` returns the other values and the paths of the secrets that are set.

**Writes.** `set(patch, { actor, request })` runs in one transaction: it locks the row, applies the patch to the decrypted current values, validates the result against the schema, seals the secrets, and writes the row. If no value changed, nothing else happens. Otherwise it appends an audit entry `core:settings.changed` (the target is the plugin; the metadata holds the scope, its id, the changed top-level keys and the before and after values, with secrets masked), emits the outbox event `<plugin id>.settings.changed` (payload: scope, scope id and changed keys, no values), and publishes the `cache` message `settings:<plugin id>:<scope>:<scope id>` on the bus.

**Patch semantics.** A key that is `undefined` is left alone. `null` clears an optional field, and a required one then fails validation. A blank secret keeps the stored value. Groups are patched field by field; lists and rows are replaced whole.

**Reads and caching.** Reads go through the bus cache with the stored (sealed) value, so the cache never holds a plaintext secret. Each entry is invalidated by its `cache` message and expires after the cache's 30-second time to live. Decryption happens on each `get()`.

**The walker.** It accepts strings (with `email`, `url`, length and `trim`), numbers (with `integer` and bounds), booleans, picklists, nested objects (groups), arrays of strings or numbers (lists), arrays of objects (rows), and the `optional`, `nullable` and `nullish` wrappers. Its widgets are `text`, `textarea` and `password` for text, `switch` and `checkbox` for booleans, and `select` and `radio` for picklists. Any other kind, check, transformation or widget is an error when the manifest is validated, and so is a secret that is not a text value. A secret inside a list of objects is an error too: the form cannot yet tell the stored value of one row from another.

**The form.** `src/lib/components/settings/SettingsForm.svelte` is host-only (not an SDK export). It starts blank for secrets, shows whether a value is stored, and clears a stored optional secret only after `ConfirmDialog`. Labels and help texts are i18n keys of the plugin, resolved by the caller; the form's own texts are core messages.

## Consequences

- A plugin's settings are visible to administrators through `view()` only. The admin screens that call these functions come with P3-9, which also adds the remote functions and the permission checks. This ADR adds no route and no permission.
- Meeting-type settings disappear with their type, and the other scopes do not clean up: a user's rows remain when the user is deleted. The user-deletion path must remove them; this is noted for the task that adds user deletion.
- Rotating `SETTINGS_ENCRYPTION_KEY` makes every stored secret unreadable; plugins must be configured again. This follows from the key's role (ADR 0026 has the same consequence for local links).
- The outbox name format (`<namespace>:<name>`, see ADR 0030) has no `/`, so the event is `<plugin id>.settings.changed`, not `<plugin id>/settings.changed` as the specification writes it.
- Secrets inside lists of objects (the calendar plugin's accounts, for instance) are not supported yet. The form needs a row identity before it can keep a stored secret for the right row; the owner decides how when that plugin is built.
- A change of a value is visible on every instance within the bus's delivery time. A missed message is bounded by the 30-second time to live.
