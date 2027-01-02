---
title: Developing plugins
order: 20
audience: developer
---

# Developing plugins

A plugin lives in a repository of its own. You develop it next to a clone of Tingbok (the *host*), test it without the host, and release it as a git tag that operators compile into their image ([Installing plugins](installing-plugins.md)).

## Set up a workspace

You need Git, **Node.js 26** (the host's `.node-version` names the exact version) and Docker. `<version>` is the Tingbok release your instance runs; the plugin SDK has the same version number.

> No release is published yet. Until the first one, follow [Before the first release](#before-the-first-release) for steps 1 and 2.

1. **Clone the host** and install it:

   ```sh
   git clone --branch v<version> https://github.com/aarondoet/tingbok.git
   cd tingbok
   npm ci
   docker compose -f docker-compose.dev.yml up -d
   cd ..
   ```

2. **Write a plugin** next to it, from the SDK's template:

   ```sh
   npx -p https://github.com/aarondoet/tingbok/releases/download/v<version>/plugin-sdk-<version>.tgz tingbok-plugin new acme:budget
   cd budget
   npm install
   npm run i18n
   npm run typecheck
   npm test
   git init
   ```

   The id is `<namespace>:<name>`; the namespace is yours (`builtin` is reserved), and the folder is named after `<name>`. The command refuses a folder inside a Tingbok checkout and a folder that already holds files. The template has a manifest, a server entry with one action, a client entry with one page, messages in English and German, and a test.

3. **List the plugin in the host**, in the git-ignored file `tingbok/plugins.local.ts`:

   ```ts
   export default [{ path: "../budget" }];
   ```

4. **Start the host:**

   ```sh
   cd ../tingbok
   npm run dev
   ```

5. **Enable the plugin.** A new plugin starts disabled. Open <http://localhost:5173/admin/plugins>, sign in as the user `admin` of the mock sign-in provider (which `npm run dev` starts) and enable it. Then open its page, <http://localhost:5173/x/acme/budget/hello>.

The development database remembers the choice, so you do this once per plugin.

## Before the first release

The SDK tarball comes from a GitHub Release. Without one (or to try SDK changes that are not released), pack it from the host. In step 1, clone without `--branch v<version>`. Then, from the folder that holds `tingbok/`:

```sh
(cd tingbok && npm run pack -w @tingbok/plugin-sdk)
npx -p ./tingbok/build/sdk/tingbok-plugin-sdk-0.0.0.tgz tingbok-plugin new acme:budget
cd budget
npm install ../tingbok/build/sdk/tingbok-plugin-sdk-0.0.0.tgz
npm run i18n
npm run typecheck
npm test
git init
```

Use the file name that `build/sdk/` holds. Continue with step 3 above.

This leaves a `file:` dependency in the plugin's `package.json`, which `tingbok-plugin check` reports and an image build cannot install. Replace it with the release's URL before you commit.

## Keep git clean

The plugin repository holds plugin files only: sources, tests, `package.json`, `package-lock.json`, the README, `api.snapshot.json` and `.gitignore`. It never holds a host file, an environment file, `.dev/` or build output.

- Commit `package-lock.json`. The image builder installs the plugin from it and refuses a plugin without one.
- Depend on the SDK by the release tarball URL, never by a `file:` path into a host checkout, which would commit one machine's path.
- Do not commit `i18n.gen.*`; it is generated from `messages/` (the template ignores it).
- What a development run needs is git-ignored in the host (`plugins.local.ts`, `.env.development.local`, `.dev/`, `build/`, `node_modules/`), so updating the host never conflicts with a plugin.

`npx tingbok-plugin check`, run in the plugin folder, fails when the folder holds `plugins.local.ts`, `plugins.config.ts`, `.env*`, `.dev/` or `build/`, when a dependency is a `file:` path, when `package.json` lacks the `tingbokPlugin` field, or when a message file is not a JSON object.

## Hot reload

`npm run dev` in the host needs no build step. When you save a file of a plugin:

| Changed | What happens |
| --- | --- |
| The manifest or a message | The page reloads with the new texts. |
| The client entry or a component | The open page updates in place, and its state stays where Svelte keeps it. |
| The server entry, or a server module it imports | Its `setup` runs again, and its routes, actions, hooks and jobs are replaced. A request in flight finishes on the old code. |
| A new migration file | It is applied when the plugin is next enabled or the host restarts. |

A `setup` that throws keeps the plugin disabled until the file is fixed; the error appears in the development overlay.

A reload does not clean up timers or other in-process state that `setup` created, so keep scheduled work in the job queue, and check with a fresh `npm run dev`. Only the development server reloads; the production build contains none of this.

## Several plugins in one host

Keep one host and list every plugin folder:

```ts
// plugins.local.ts, in the host
export default [{ path: "../budget" }, { path: "../printer/ipp" }];
```

Plugins may depend on each other and on the built-ins, as they do in production. One repository may hold several plugins in subfolders; one plugin per repository is the simpler layout. Only `path:` entries load in development: git references and npm packages are installed by the image builder. The list is read when the development server starts, so restart it after you add or remove an entry.

## Developing a plugin outside this repository

The SDK is not on a package registry. Every GitHub Release attaches the packed SDK, `plugin-sdk-<version>.tgz`, with `plugin-sdk-<version>.tgz.sha256`. To verify a download:

```sh
sha256sum -c plugin-sdk-<version>.tgz.sha256
```

The template (`tingbok-plugin new`) is the normal start. To set up a project by hand instead:

1. **Lay it out:** a `package.json` with the `tingbokPlugin` block (the plugin id and its entry points), `manifest.ts`, `server.ts`, `client.ts` and `messages/<locale>.json` for `en` and `de`. A plugin with many messages may split a locale into topic files, `messages/<locale>/<topic>.json` (any file names, any depth): all files of a locale are merged, and a key defined twice is reported as a warning.
2. **Install the SDK and its peers.** npm installs the required peer dependencies itself; add the optional ones (`typescript`, `vite`, `temporal-polyfill`, and the editor libraries for `@tingbok/plugin-sdk/editor`) when you use them.
3. **Generate the message module:** `npx tingbok-plugin i18n` writes `i18n.gen.js` and its types from `messages/`. Run it after every change to the messages, and do not edit the files.
4. **Type check:** `npx svelte-check --tsconfig ./tsconfig.json`.
5. **Test:** see below.

The SDK of the release your plugin targets must satisfy the manifest's `apiVersion`.

## Tests without the host

`npm test` needs neither a host checkout nor a build. The template's test (`tests/plugin.test.ts`) runs the conformance checks against a real PostgreSQL 19 and renders the page.

- Without `DB_NAME`, a PostgreSQL container is started for the run (Docker).
- Otherwise the `DB_*` variables (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL`) name a throwaway database. Its user must be allowed to create roles and schemas.

The testkit runs your plugins with the same runtime the application uses: the same dependency resolution, schema provisioning, grants, hooks and server setup.

| Import | What it gives you |
| --- | --- |
| `@tingbok/plugin-sdk/testing` | `createTestHost`, `conformanceChecks`, `datasetChecks`, `databaseFromEnv` and `FakeClock`, and in-process fakes of the services plugins talk to: `startFakePrinter` (IPP), `startFakeCaldav` (CalDAV), `startFakeMail` (an SMTP server that records what it receives) and `startFakeBigBlueButton` (the `create` and `join` calls of a BigBlueButton server). |
| `@tingbok/plugin-sdk/testing/vite` | `pluginTesting({})`, a Vite plugin for Vitest that gives the SDK's components their texts and processes the theme stylesheet. |
| `@tingbok/plugin-sdk/runtime`, `/runtime/server`, `/runtime/database` | The runtime itself, for tests of its pieces (`/runtime/database` is Node only). |

**Messages in tests.** The host compiles your messages. In a test, mock `i18n.gen.js` with references built from `messages/en.json`, as the template does. To render a component on the server, call `setContextProvider` from `@tingbok/plugin-sdk/i18n` first, because the host sets the locale in its layout.

**A test host** for tests of your own behaviour:

```ts
import { createTestHost, databaseFromEnv, type TestPlugin } from "@tingbok/plugin-sdk/testing";
import manifest from "./manifest.ts";
import server from "./server.ts";

const plugin: TestPlugin = { manifest, server };

const host = await createTestHost({
	plugins: [plugin],
	database: databaseFromEnv(process.env),
});
try {
	// host.order: the plugins that run, dependencies first.
	// host.failures: plugins that are enabled but could not start, with the reason.
	// host.action(id, name): a registered action, with its permission.
	// host.db(id): the plugin's own database handle, connected as its role.
	// host.exportsOf(id): the exports of a running plugin.
	// host.events and host.logs: what the plugin emitted and logged.
	// host.enqueued: the jobs the plugin enqueued. The queue does not run them.
	// await host.deliverEvents(): runs the `after` handlers of the recorded events.
} finally {
	await host.close();
}
```

`plugins` lists every installed plugin; `enabled` lists the ones an administrator enabled (default: all). A plugin whose migrations fail or whose `setup` throws is listed in `host.failures`, as in the application. A plugin's `migrations` is the absolute path of its Drizzle migrations folder.

**Clocks.** Inject the clock instead of reading the system time:

```ts
import { FakeClock } from "@tingbok/plugin-sdk/testing";

const clock = new FakeClock();
const host = await createTestHost({ plugins, database, clock, timeZone: "Europe/Berlin" });
```

There are no other fake services yet: a plugin that uses a host service the release does not have (mail, printer, calendar) gets the same error as in the application.

**Conformance checks.** Every plugin passes them; the template registers them:

```ts
for (const check of conformanceChecks({
	plugins: [plugin /* and the plugins it depends on */],
	id: "acme:budget",
	database: () => databaseFromEnv(process.env),
})) {
	it(check.name, check.run);
}
```

They check that:

- the manifest is valid and names the plugin's own id;
- the plugin resolves its dependencies and runs;
- every permission it declares is registered, without conflicts;
- `setup` defines every hook point the manifest declares;
- it behaves correctly with each dependency below, inside and above its range;
- a second provisioning applies no migration;
- its database role reaches its own schema and outbox and nothing else;
- its events can be redelivered without failing;
- it does not read a plugin it has not declared as a dependency.

The checks cover what this release implements; a later release may add checks.

## Core hook points

Core fires these points; a plugin registers with `ctx.hooks.before`, `after` or `resolve` (the modes are in the table). A `before` handler runs in the operation's transaction before it writes: it may return a partial patch (merged in order) or throw `HookAbort` with a message, which refuses the action with the error `hook-aborted` and your message. An `after` handler is delivered through the outbox after the commit, on any instance and at least once, so it must be idempotent: its second argument, `event`, has an `id` that is the same for every delivery of one event, so store it with what must happen only once. A plugin that is not enabled receives nothing. The date in an `after` payload is ISO text (`2026-12-24`, `2026-12-24T19:00:00`), because the outbox stores JSON.

**The shared hook context.** Every call of a point (`hooks.run`) creates one empty, mutable `context` object. `before` handlers get it as their second argument and `wrap` handlers as their third, so a handler that runs earlier can leave helpers or precomputed values for the ones after it. Unlike a returned patch, the context is never merged into the payload, so it does not reach the function a `wrap` point wraps. For a call that runs both modes (a point that permits `before` and `wrap`, run with `inner`), the order is fixed: all `before` handlers first, then the `wrap` handlers, with the same object. `after`, `resolve` and `collect` handlers get no context. Handlers run in the usual order (core, then plugins by dependency order, then priority), so a handler can rely on the values of plugins it depends on. A library plugin types its values by augmenting `HookContext`:

```ts
declare module "@tingbok/plugin-sdk" {
	interface HookContext {
		someValue?: number;
	}
}

ctx.hooks.before("protocol.create", (_payload, context) => {
	context.someValue = 5; // a later handler reads context.someValue
});
```

| Point | Mode | Fired by | Payload |
| --- | --- | --- | --- |
| `protocol.create` | before, after | creating a protocol | `typeId`, `date`; a `before` patch may change `date` (a date, not a time). The `after` event adds `protocolId` |
| `protocol.update-meta` | after | the indexer, when the schedule in the front matter changed (`date` is absent when it was removed) | `protocolId`, `typeId`, `date?`. There is no `before` step: the text is already stored |
| `protocol.status-change` | after | every status change of a protocol (start, compile at the first draft, reopen, publishing, a publish failing back, and unpublishing) | `protocolId`, `from`, `to`. The outbox event is `core:protocol.status-change`, which webhooks receive |
| `protocol.before-compile` | before | every compile of a protocol, also the one publishing runs, ahead of its transaction | `protocolId`, `typeId`. The place for edits that the compile should read. It runs again with each compile, so make it repeatable |
| `protocol.compiled` | after | a finished compile: the IDs are in the text | `protocolId`, `typeId` |
| `protocol.before-publish` | before | the first step of publishing, before the compile | `protocolId`, `typeId`. The place for system edits that belong in the frozen text (the calendar plugin captures its events here); a veto stops the publish. A handler that edits the text does so through the collaboration write path |
| `protocol.publish` | before, after | publishing: `before` after the lint gate and before the status moves to `publishing` (a veto ends the publish, the protocol stays a draft); `after` in the commit of the publish | `protocolId`, `typeId`. The todos and motions plugins clear the draft flag of the protocol's items in their `after` handlers |
| `protocol.unpublish` | before, after | unpublishing | `protocolId`, `typeId`. Handlers flag the protocol's items as drafts again |
| `export.publish.extra` | before | publishing, when the PDFs are rendered | `protocolId`, `typeId`, `extras`: push `{ kind, filename, html }` entries; each page is printed under the export's content security policy (no script, no network) and stored as a public export of the given `kind` in the publish commit |
| `export.pdf.section` | collect | every PDF export of a protocol | `protocolId`, `typeId`, `version` (`public` or `internal`), `locale`; answer with a list of `{ id, title?, html }`. Templates print the sections as `sections`, the built-in one after the agenda. The page runs no script and loads nothing from the network. Escape what comes from users, and show internal parts only when `version` is `internal` |
| `export.pdf.context` | before | every PDF export of a protocol | `protocolId`, `typeId`, `version`, `variables`: return `{ variables: { ...payload.variables, name: value } }` to give templates a variable, made of plain data. The app's own cannot be replaced |
| `export.pdf.block` | wrap | every block of a plugin's type in a PDF | `protocolId`, `typeId`, `block` (its `lang`), `attributes`, `body`, `version`; return the HTML of the block, or call `next()` for the app's. The rules for the HTML are those of `export.pdf.section` |
| `protocol.delete` | before, after | deleting a protocol | `protocolId`, `typeId` |
| `document.before-store` | before | every update a person sends to the editor (not the server's own edits, such as the indexer's IDs) | `protocolId`, `typeId`, `text` (the text the update would produce). A patched `text` is stored as a further edit by the server; `HookAbort` refuses the update, which then stays unsaved in the editor |
| `document.indexed` | after | the end of an indexing run | `protocolId`, `typeId`, `upToId` |
| `document.draft-saved` | after | people's edits of a draft, once they are indexed. The edits of plugins do not fire it, so a handler that edits does not start itself again | `protocolId`, `typeId` |
| `agenda.lock` | before | a rule that is about to lock the agenda; `HookAbort` keeps it open | `protocolId`, `typeId` |
| `rule.fire` | before, after | a rule of a meeting type that is due. `HookAbort` skips its action for good, and the rule's history shows your message | `protocolId`, `typeId`, `ruleId` |
| `type.save` | before, after | saving a meeting type's settings (`before` runs for an update; creating a type has the `after` event only) | `typeId` |
| `type.access-changed` | after | a change of a meeting type's access lists (not when the same groups are saved again) | `typeId`. `ctx.types.readers(typeId)` answers with the new readers |
| `attachment.upload` | before, after | uploading an attachment | `protocolId`, `typeId`, `name`; a `before` patch may rename the file. The `after` event adds `attachmentId` |
| `attachment.delete` | after | removing an attachment | `protocolId`, `attachmentId` |
| `mention.resolve` | collect | a mention such as `@anna` that the app has to understand | `name`, `protocolId`, `typeId`, `field?` (the field it stands in, such as `assignees`); answer with a claim `{ tier, kind, id, label, pluginId }` or nothing. The best `tier` wins: `field`, `protocol`, `registry`, `directory` |
| `mention.suggest` | collect | typing `@` in the editors | `query`, `protocolId`, `typeId`, `field?`; answer with a list of such claims |
| `webhook.dispatch` | before | each delivery to a webhook; `HookAbort` drops it, and its log says so | `event`, `webhookId` |
| `settings.changed` | after | a plugin's settings change in a scope, in the transaction that stores them; the outbox event is `core:settings.changed` | `pluginId`, `scope` (`global`, `user` or `meetingType`), `scopeId?`, `changed` (the names of the keys, never their values). A plugin receives it for its own settings and those of the plugins it declares as dependencies |
| `protocol.badges` | collect | the protocol page (for the signed-in reader) and the public page (for the anonymous actor, since that page is the same for everyone), on every view | `protocolId`, `typeId`, `actor`; answer with a list of `{ label, tone, protocolId? }`: `label` is the whole meaning in the reader's language, `tone` (`neutral`, `success`, `warning`) only supports it. Core renders the badges under the title on the server. For `protocolId`, core adds a link with that protocol's public label only when the reader may read it there. A badge is public metadata, never internal text; keep the handler quick |
| `auth.login` | before, after | a sign-in: `before` ahead of the session (`HookAbort` refuses it, and the sign-in page shows your message), `after` once it exists | `userId` |
| `user.created` | after | the first sign-in of an account | `userId`, `username?`, `name`, `email`, `locale` |
| `user.updated` | after | a sign-in with changed details | `userId`, `changed` (`name`, `email`, `locale` or `username`) |
| `user.deleted` | after | the deletion of an account. Delete what you store about it | `userId` |
| `group.changed` | after | a change of an account's SSO groups | `userId`, `groups`, `added`, `removed` |
| `plugin.enable` | before, after | an admin enabling a plugin; `HookAbort` refuses it | `pluginId` |
| `plugin.disable` | before, after | an admin disabling a plugin. After a refusal the admin sees your message and can disable the plugin anyway. A plugin is not asked about itself | `pluginId` |
| `time.timezone` | resolve | `getTimezone()` | `protocolId?`, `typeId?`, `userId?`; return an IANA zone, or nothing to leave it to the next handler and the instance zone |
| `seo.head` | wrap | the head of a public page, and of the start and the sign-in page of the app | `page` (`protocol`, `plugin-page` or `app-page`), `locale`; call `next()` and return its head with your changes, such as `links` to a feed (`rel: "alternate"`, a media type, an absolute address and a title). Core checks the result and uses its own head when it is invalid. Whether a page is indexed is not part of it |
| `seo.indexing` | resolve | the decision whether search engines may list a public page | `page`, `core` (the decision of the settings); return `index` or `noindex`, or nothing to leave it |
| `seo.robots-txt` | wrap | `robots.txt` | `groups` (`userAgents`, `allow`, `disallow`), `sitemaps`; call `next()` and return its answer with your changes. What the app allows and the sitemap stay |
| `seo.indexing-changed` | after | a change of a search-engine setting: a protocol's, a meeting type's or the site's | `scope` (`protocol`, `type` or `settings`), `id?` |

**Nobody is locked out by a mistake.** At `auth.login` and `plugin.disable` only a `HookAbort` refuses. A `before` handler that fails there in another way, or takes too long, is logged and skipped.

**Other plugins' events.** A plugin observes an event another plugin emits with `ctx.hooks.after("<ns>:<name>/<event>", handler)`, through the same outbox delivery. It may observe its own events and those of the plugins it declares as dependencies (required, optional or recommended); any other event is refused when the plugin starts. The producer types its payload by augmenting `PluginEvents`. An event usually arrives a few seconds after the transaction that emitted it; when the instances' connection to each other is down, it takes up to a minute.

## Whose rights your code has

Your code always acts for somebody, and `ctx.protocols`, `ctx.types`, `ctx.access`, `ctx.permissions` and the exports of other plugins give it what that somebody may do. You pass no user to them. `ctx.actor()` says who it is.

| Code | Acts for |
| --- | --- |
| Actions, routes, page loads, availability answers | the caller: a user, an API key or a visitor |
| `disclose` of a dataset | the user who exports |
| The loader of `ctx.cache.cached` | a visitor, because everybody shares the value |
| Hooks, events, jobs, the other dataset handlers, `setup` | the system, which may do everything |

A read answers a caller without the rights as if the thing did not exist. A write throws `AccessDenied`, which the host answers with 403.

Change it on purpose, for the one step that needs it:

- **`ctx.asSystem(fn)`** runs `fn` at system level. Check first what the caller may ask for, and return no more than they may see. Search for `asSystem(` when you review a plugin.
- **`ctx.asUser(id, fn)`** lets a job or a webhook act for a user, with their current groups. It works only at system level.
- **`ctx.asAnonymous(fn)`** runs `fn` as a visitor, for a text that everybody gets.

```ts
ctx.jobs.define("digest", async ({ userId }) => {
	const types = await ctx.asUser(userId, () => ctx.types.readable());
	// …
});
```

A hook runs at system level even when a user caused it. When its payload names an `actor` and the answer is for them, use `forActor(ctx, actor)(fn)` from the SDK.

**Your own exports** run for whoever the calling plugin's code acts for, so check with the same services: answer `undefined` or an empty list for what the caller may not read. An export that only its caller can judge, such as sending a mail, starts with `requireSystem(ctx, "Sending a mail")`; the other plugin then checks its user and calls it in `asSystem`.

## Asking for a fresh sign-in

Some steps need proof of who is at the computer, such as a signature. Being signed in is not enough: somebody may have left their browser open. Ask the user to sign in again at the identity provider:

1. In your action, check `await ctx.auth.confirmedUntil()`. It is `undefined` while the user has not confirmed that it is them. Answer with a code of yours, so that your page can tell them.
2. On your page, link to `confirmPath(path)` from `@tingbok/plugin-sdk/auth`, where `path` is the page to come back to.
3. The user signs in again and comes back. For 5 minutes, `confirmedUntil` says until when that counts.

```ts
import { confirmPath } from "@tingbok/plugin-sdk/auth";

handler: async ({ id }, { db }) => {
	if ((await ctx.auth.confirmedUntil()) === undefined) return { problem: "confirm" };
	await sign(db, id);
	return {};
},
```

The confirmation belongs to one browser. Jobs, hooks, API keys and code inside `ctx.asSystem` never have one, so check it before you go beyond the rights of the user. If the identity provider does not say when the user signed in, nobody can confirm, and the page tells them why. In tests, `host.confirmIdentity(userId)` stands for signing in again.

## Changing protocols

Every write runs for whoever your code acts for (see [Whose rights your code has](#whose-rights-your-code-has)). A user needs the permission in the table, and an open editor shows the change at once. The audit log names your plugin with every write.

| Call | Does | A user needs | At system level |
| --- | --- | --- | --- |
| `edit({ protocolId, change })` | changes the text: front matter, agenda items, blocks or all of it | `core:protocol.edit` and `core:protocol.read-internal` | `"edit"` |
| `editFrontMatter`, `editBlocks`, `appendToItem` | change one key, the blocks of one type, or add to one agenda item | `core:protocol.edit` | `"edit"` |
| `issueIds({ protocolId, namespace, count })` | gives new IDs, such as `M-12`, for items you are about to write | `core:protocol.edit` | `"edit"` |
| `create({ typeId, date, … })` | creates a planned protocol from the type's agenda, or from your `markdown` | `core:protocol.create` | `"create"` |
| `deletePlanned(protocolId)` | deletes a protocol that is still planned | `core:protocol.delete` | `"create"` |
| `changeStatus({ protocolId, to })` | starts, reopens (`"in-progress"`) or compiles (`"draft"`) | `core:protocol.edit` | `"lifecycle"` |
| `publish({ protocolId })`, `unpublish(protocolId)` | publish a draft, or take it back to a draft | `core:protocol.publish`, `core:protocol.unpublish` | `"lifecycle"` |
| `ctx.attachments.add(…)`, `remove(…)` | add and remove [attachments](#files) | `core:attachment.upload` | `"attachments"` |

**Declare what your plugin does by itself.** A hook, a job, an event handler or a step in `asSystem` needs the entry of the last column in the manifest, for example `protocolAccess: ["edit", "lifecycle"]`. Admins see it on the plugin page before they enable the plugin, and without it the call throws a `ProtocolAccessError`. What you do for a user needs no declaration.

**The draft.** `change` gets a `ProtocolDraft` of the current text and changes it in place:

```ts
await ctx.protocols.edit({
	protocolId,
	change: (draft) => {
		draft.setFrontMatter("location", "Town hall");
		draft.addItem({ title: "Budget", content: "See the attachment." });
		for (const block of draft.blocks("motion")) {
			draft.updateBlock(block.position, {
				data: { ...block.data, status: "open" },
			});
		}
	},
});
```

- `change` runs inside the write. Keep it quick, synchronous and without side effects, and load what it needs before. When it throws, nothing is written.
- Only the lines you changed are written, so the authorship of the others and the cursors of open editors stay.
- The draft shows internal parts, also when the caller did not ask for them. Return nothing from them.
- Items are named by their `anchor`, blocks by their `position`. Read `agenda` or `blocks()` again after a change that adds, moves or removes one.
- `draft.replaceBlock(position, markdown)` puts text in the place of a block, and an empty text takes it away.
- `draft.ids` lists the IDs in the text: those of blocks and task lines (`M-12`, `T-4`) and those in references (`[[M-12]]`). `draft.renameIds({ "M-12": "M-40" })` changes an item and every reference to it in this text, and `null` takes an ID away.
- A call that would change more of the agenda than it names, such as content with a heading or an open fence, throws a `ProtocolDraftError`. `setText` replaces everything and leaves that to you.

**A text from elsewhere**, such as an import, has IDs that name other items on this instance. Create the protocol first, ask `issueIds` for new ones in the namespace (`M` for `M-12`), and write the text with `renameIds` in the same `edit`.

**What holds for everybody**, the system too: a protocol that is publishing or published cannot be edited (unpublish it first), publishing runs the same checks and hooks as the button, and a block may not go where the nesting rules forbid it. A locked agenda holds users without `core:protocol.agenda.override`, but not the system.

**Creating once.** Give `create` an `originKey` when a hook, a job or an import may run twice. The second call returns the first protocol with `created: false`. All plugins share these keys, so start yours with your plugin's id.

**Publishing takes seconds**, because it renders the PDFs. Do it in a job, never in a hook that runs in a transaction.

## Rules of meeting types

People who manage a meeting type set up [rules](meeting-types.md#rules): what a rule waits for, a delay, and what it then does. A plugin can add to both lists. The manifest declares each entry with a label and the Valibot schema of what a rule may choose about it; the rule editor builds the fields from the schema.

```ts
// manifest.ts
export const QUORUM_REACHED = "acme:quorum/reached";

ruleTriggers: [
	{
		id: QUORUM_REACHED,
		label: m.trigger_reached,
		config: v.object({
			least: v.pipe(v.optional(v.number(), 10), v.title("trigger_least")),
		}),
	},
],
ruleActions: [
	{
		id: "acme:quorum/announce",
		label: m.action_announce,
		config: v.object({}),
		preview: "previewAnnouncement",
	},
],
```

**Triggers.** Report each occasion with `ctx.rules.fire`. It starts the enabled rules of the protocol's meeting type that wait for the trigger, each after its own delay.

```ts
ctx.hooks.after("acme:quorum/counted", ({ protocolId, count }) =>
	ctx.rules.fire({
		trigger: QUORUM_REACHED,
		protocolId,
		key: "reached",
		matches: ({ least }) => count >= (least as number),
	}),
);
```

- `key` names the occasion within the protocol. A rule starts once per key, so a repeated report does nothing. Use the ID of what happened, or a fixed word for something that happens once.
- `matches` gets the config of each waiting rule, with the schema's defaults, and decides whether the occasion is one for it. Without it every waiting rule starts.
- A rule does what the people who manage the meeting type chose, so it runs whatever the rights are of whoever your code acts for. Only report what really happened.
- `fire` has a transaction of its own. Call it from the handler of an event that you emit with your change, as above: the handler runs only when the change is stored, and again when the call fails.
- A rule that is added or switched on later does not start for earlier occasions.

**Actions.** The host hands a run to your plugin through the `rule.action` hook, at least once. Check `actionId`, because the hook brings the actions of every plugin, and use `ruleRunId` as the key of what you write.

```ts
ctx.hooks.after("rule.action", async ({ actionId, protocolId, ruleRunId }) => {
	if (actionId !== "acme:quorum/announce") return;
	// …
});
```

**Preview and test.** `preview` and `test` of a rule action name actions of your plugin. The rule editor shows a button for each one you name, for whoever manages the meeting type. Spread `rulePreview` into the declaration of the action for its input and output:

```ts
// actions.ts
previewAnnouncement: rulePreview,

// server.ts
ctx.actions.define("previewAnnouncement", {
	...declared.previewAnnouncement,
	permission: "core:meeting-type.manage",
	meetingType: "typeId",
	handler: async ({ typeId, protocolId, locale, config }) => {
		const protocol = await ctx.protocols.get(protocolId);
		if (protocol?.typeId !== typeId) return { notice: m.not_found() };
		return { title: m.action_announce(), text: await textOf(protocol, locale) };
	},
});
```

- `config` holds the settings on the screen, which may not be saved or valid yet. Check them against your schema.
- Check that the protocol belongs to the type, as above: the permission is only checked for the type.
- Answer `{ title?, text }` to show what the action would write, or `{ notice }` to say what happened or why there is nothing to show.

While your plugin is switched off, rules with one of its triggers or actions wait, and the editor shows them as inactive. In tests, `createTestHost({ rules: [{ id, trigger, config }] })` gives the rules, and `host.ruleStarts` lists what your plugin started.

## Protocols, access and other plugins

- `manifest.syntax` is one syntax contribution or a list of them, for a plugin that declares several block types. `syntaxContributions(manifest)` reads either.
- `ctx.access.canRead(protocolId)`, `canReadInternal` and `canEdit` say what whoever the code acts for may do. `ctx.protocols` already leaves out what they may not read; ask before you return something your plugin stored from a protocol. `canEdit` stands for `core:protocol.edit`, also while the text is frozen, for a route or a handler that treats editors differently. An action that only editors may call names the permission instead.
- `ctx.protocols.readAgenda(protocolId)` lists the agenda items with their public-safe titles, and `ctx.protocols.appendToItem({ protocolId, anchor, markdown })` appends Markdown to one of them as a structured edit.
- `ctx.time.getTimezone({ protocolId, typeId, userId })` answers with the time zone of a protocol, a meeting type or a user. Each id is optional; give all you know, because the `time.timezone` hook of another plugin decides by them. Without an answer from a hook it is the zone of the instance.
- `ctx.languages()` lists the languages of the instance, those of language plugins included.
- **Texts outside a request need a language.** In an action, a route or a page a message is written in the language of whoever asked. A job, an event handler or a hook may have nobody to ask, and `m.done()` throws there, so name the language: `m.done({}, { locale })`. Take it from what you know of the reader, or offer a setting for texts that go to a group, such as a message to a chat.
- `ProtocolSummary.draftedAt` is when a protocol first became a draft.
- `ctx.protocols.find({ publicOnly: true, order: "published", limit })` lists the protocols that have a public page by their last publish, the newest first. Call it in `ctx.asAnonymous` for a public list: that leaves out what a `permission.check` hook refuses to visitors.
- `ctx.seo.indexing(page)` is the decision whether search engines may list a page, after every setting and hook. Leave out of a public list what may not be listed. `ctx.seo.site()` gives the name of the site.
- `builtin:attendance` lets you record who came (`setPresent`, `setTimes`, `addGuest`) and tells you when the list or the quorum changed (`ctx.hooks.after("builtin:attendance/attendance.changed", …)` and `builtin:attendance/quorum.changed`). `ctx.hooks.resolve("builtin:attendance/voter.eligible", …)` gives or takes the right to vote with a reason, for a meeting or, when it is asked with a `motionId`, for that motion only; all counts follow the answer. The quorum is checked again when the attendance changes, not when your answer does. `electorateNow` says who votes and how many members there are, for several votes at once. `expectedPeople` lists the members a type expects, and `expected.changed` reports that they may be others now. The slot `builtin:attendance/attendance.panel` adds to the panel.
- `builtin:motions` lets you `get` and `list` motions and decide one in the text of a protocol with `setStatus`, with a reason. `createOutside` adds a motion that was decided without a meeting; it stays internal until the protocol you name with `recordOutside` is published. `categories` lists the vote categories, and `judgeVote` applies the rule of one to a vote your plugin took. Two hook points let you take part in decisions: `ctx.hooks.resolve("builtin:motions/motion.outcome", …)` judges a vote by a rule of your own in place of its category, and `ctx.hooks.collect("builtin:motions/motion.before-decide", …)` refuses a decision with a reason, which also blocks publishing a status that was typed by hand. `MotionCard` and `VoteBar` (`usePlugin("builtin:motions")`) show motions on your own pages and can be replaced, and the slots `builtin:motions/motion.card` and `builtin:motions/motion.page` add to the ones of the app.
- `builtin:todos` lets you `get` and `list` todos, read what only the public parts say about one (`publicText`, for a text that leaves the app), `create` one in a protocol that can still be edited, and `change` one (`setStatus`, `assign`) outside of its protocols. `builtin:todos/todo.before-change` and `builtin:todos/reminder.before-send` can refuse with a reason. `TodoRow` and `TodoList` (`usePlugin("builtin:todos")`) show todos on your own pages, the slots `builtin:todos/todo.actions` and `builtin:todos/todo.page` add to the ones of the app.
- `builtin:people` lets you read and change people, groups and memberships, for whoever your code acts for: reading needs `builtin:people.read`, changing `builtin:people.manage`. Handlers of `builtin:people/person.before-archive`, `person.before-merge` and `person.before-forget` return a reason to object; an admin can go on with a reason of their own, a retention rule keeps the person. The slots `builtin:people/person.card` (readers see it too) and `builtin:people/people-group.card` add to the cards, and `person.resolve-extra` adds badges. `registerField` adds a field, see below.
- `builtin:people` also shows whether a person or group wants reminders (`reminders`).
- `builtin:mail` sends mail with `sendMail`, when `isConfigured()` says that mail is set up. A handler of `builtin:mail/mail.before-queue` sees each new mail with the plugin that sends it, and changes its recipients, copies, answer address, text and files, or refuses it. `registerTransport` adds a way to send mail and `registerRecipientType` a kind of recipients, see below.
- `builtin:printer` prints a protocol or a block (`printDocument`) or any PDF of yours (`printPdf`), for whoever your code acts for or, as the system, for nobody; `jobStatus` says where the job stands. A handler of `builtin:printer/job.before-queue` sees each new job with the plugin that prints it, and changes its name, options and document or refuses it. The events `builtin:printer/job.completed` and `job.failed` report its end. `registerTransport` adds a way to reach printers, see below.
- `builtin:meetings` lists the meetings still to come (`upcoming`) and says whether the minutes of a protocol are approved (`approvalOf`), for whoever your code acts for. `repliesOf` lists what the invited members answered. The events `builtin:meetings/meeting.planned`, `meeting.moved` (with the date and place before) and `meeting.cancelled` report every planned protocol, whether a meeting block, a recurrence or a person planned it. A handler of `builtin:meetings/protocol.before-approve` returns a reason to refuse an approval, whether an editor, another plugin or an accepted motion gives it. `ctx.hooks.resolve("builtin:meetings/meeting.url", …)` supplies the URL of an online meeting. The slots `builtin:meetings/meeting.card` and `builtin:meetings/approval.panel` add to each meeting of the card and the dashboard's list, and to the panel that approves the minutes.
- `builtin:retention` lets you keep a protocol from being deleted with a legal hold of your own (`holdSet`, `holdLift`), and `isHeld` says whether anyone holds it. Each plugin lifts only its own hold. A handler of `builtin:retention/record.before-purge` throws `HookAbort` with a reason to keep a record that a run is about to purge; a handler that fails keeps it too. The events `builtin:retention/records.purged`, `hold.set` and `hold.lifted` report what happened. Data of your own gets rules when its dataset declares a purge.
- `builtin:search` searches for whoever your code acts for (`query`), with the kinds, meeting types, dates and facets you name. A user's searches count towards their searches per minute. Put things of your own into the index at system level, in hooks, events and jobs: `registerSourceKind`, then `upsertEntry` and `removeEntry`, and a full sync (`beginSync`, `endSync`) in `ctx.hooks.after("builtin:search/rebuild", …)`. An entry is found by those its `access` and `audience` name, so push the public and the internal text as two entries. `ResultRow` draws a result: `ui.override("builtin:search/ResultRow", …)` draws your own kind and shows the original for all others. `HandleField` is the filter for people and groups by their handles. `registerExtractor` reads the text of attachments, see below.
- `builtin:calendar` writes the events of your plugin into the calendars of whoever they are for (`upsertEvent`, `removeEvent`), under a kind you declare with `registerSourceKind`, and creates events in one calendar (`createEvent`) for whoever your code acts for. `recurrence` makes an event a series; `changeEvent` and `cancelEvent` change what `createEvent` made, for a series also one date, or one with all following (`listDates` names them). Events can have `reminders` and `attendees`: people or mail addresses, who get an invitation by mail and answer through its links. `attendeesOf` lists the answers and `builtin:calendar/attendee.replied` reports each one. A handler of `builtin:calendar/event.before-write` sees each event before it is written, and each new version of it, and changes or refuses it. `registerProvider` adds a calendar service, see below.
- Official plugins, which are installed separately, describe in their own guides what they offer to other plugins.

### Types of other plugins and of your own

`ctx.plugins.get`, `usePlugin`, `ctx.hooks`, slots and `usePluginActions` know the types of a plugin once its declarations are part of your type check. Import them for their types only:

```ts
import type {} from "@tingbok/plugin-sdk/builtin/todos";

const todos = ctx.plugins.get("builtin:todos"); // typed, or undefined while the plugin is off
```

- **Built-in plugins:** the SDK has an entry for each, `@tingbok/plugin-sdk/builtin/<name>`, with everything its `types.ts` declares. They match the release the SDK comes from.
- **Plugins that are installed separately** come without types, so `ctx.plugins.get` answers `unknown`. Write down the part you use as an interface of your own, from the plugin's guide, and name it where you get the exports: `ctx.plugins.get("acme:budget") as Budget | undefined`.
- **Your own plugin:** declare your actions, so that `usePluginActions` knows them, and what others use of you (`PluginExports`, `PluginClientExports`, `PluginEvents`, `PluginHookPoints`, `PluginSlots`, `PluginComponents`, `PluginLiveTopics`):

```ts
// types.ts, imported by client.ts with `import type {} from "./types.ts";`
import type { declared } from "./actions.ts";

declare module "@tingbok/plugin-sdk" {
	interface PluginActions {
		"acme:budget": typeof declared;
	}
}
```

### Registering with another plugin

Some exports take something from you, such as a field, a way to send mail or an extractor. Register with `ctx.plugins.extend(id, register)` in your setup. `register` gets the exports of that plugin once on every instance, also while it is switched off, so everything is in place when an admin switches it on. Nothing happens when the plugin is not installed, or its version is outside the range you declare.

Do nothing else in `register`: the plugin may be off. Everything you call at other times, in handlers and jobs, comes from `ctx.plugins.get`.

### A field on people

Your plugin can add a field to people, such as a phone number. The People page shows and edits it, and it is part of the CSV files, the data set `people` and the export of a person's data. Register it in your setup:

```ts
ctx.plugins.extend("builtin:people", (people) =>
	people.registerField({
		id: "phone",
		label: m.phone,
		type: "text",
		visible: "readers",
		read: (personIds) => phonesOf(personIds),
		check: ({ value }) =>
			isPhone(value) ? undefined : { reason: m.not_a_phone },
		write: ({ personId, value }) => savePhone(personId, value),
	}),
);
```

- You store the values in your own tables. The types are `text`, `multiline`, `date` and `choice` (with `options`); the length, the date and the choice are checked before you are asked.
- Managers of the people see and change the field. `visible: "readers"` shows it to everyone who may read the directory.
- Refuse a value in `check`, not in `write`. An error in `write` undoes the change of the person, but not what other plugins already wrote for it: every plugin has a database connection of its own.
- `write` gets `null` to remove a value, also when a person is merged or forgotten. That is tried again after an error, so writing the same thing twice must do no harm.
- `fieldsOf` gives you the fields of all plugins for some people, as far as whoever your code acts for may see them.

### A way to send mail, and kinds of recipients

Register both in your setup:

```ts
ctx.plugins.extend("builtin:mail", (mail) => {
	mail.registerTransport({
		id: "api",
		label: m.transport,
		isConfigured: async () => (await apiKey()) !== undefined,
		send: ({ deliveryId, to, cc, replyTo, subject, text, html, attachments }) =>
			postToService(/* … */),
	});
	mail.registerRecipientType({
		id: "holder",
		label: m.holders_of_an_office,
		value: m.name_of_the_office,
		resolve: async ({ typeId, value }) =>
			(await holdersOf(typeId, value)).map((personId) => ({ personId })),
	});
});
```

- An admin chooses one transport for the whole instance. While it is chosen, nothing goes out through SMTP, also when your plugin is off.
- `send` resolves once the service has taken over the mail. When it throws, the mail is tried again, five times in all, and the log shows the message of the error, so leave secrets out of it. `deliveryId` stays the same for every attempt: pass it on if the service recognises repeated requests.
- Your plugin has its own settings, the sender's address among them, and declares the hosts it talks to.
- A kind of recipients appears in the settings of a meeting type and in the rules for mail. `value` is the label of a text they ask for; leave it out when you need none. Answer with people (`personId`) or addresses.
- `resolve` runs when the mails are written. When it throws, the other recipients get their mail and yours are tried again.

### A way to reach printers

Printers are reached with IPP. For any other way, such as a print service on the web, register a transport in your setup:

```ts
ctx.plugins.extend("builtin:printer", (printer) =>
	printer.registerTransport({
		id: "api",
		label: m.print_service,
		address: m.printer_number,
		send: async ({ jobId, address, jobName, options, document }) => {
			const job = await postToService(/* … */);
			return { state: "printing", handle: job.id };
		},
		status: async ({ handle }) => progressOf(await askService(handle)),
		test: async (address) => (await printerAt(address))?.state,
	}),
);
```

- An admin chooses the connection of each printer. `address` is the label of a text the settings ask for with it; leave it out when you need none.
- `send` says what became of the job: `printing` with a `handle` that names it, a final state (`completed`, `aborted`, `canceled`), `refused` with a reason, or `unreachable` with a reason when nothing left for the printer. Only `unreachable` is tried again, six times in all.
- When `send` throws, nobody knows whether the job was printed. It ends as unknown and is never sent again by itself, so catch what happened before the job left and answer `unreachable`.
- `status` is asked every 30 seconds, for a day at most. A service that cannot be asked answers `completed` in `send`, once it has taken over the job.
- People see the reasons in their job list, so leave secrets out of them.
- While your plugin is off, its printers are not offered, and waiting jobs are tried again and then fail. They never go to another printer.

### A calendar service

`builtin:calendar` speaks CalDAV. For a service with an API of its own, register a provider in your setup. People then choose it when they add an account, and its calendars work like all others:

```ts
ctx.plugins.extend("builtin:calendar", (calendar) =>
	calendar.registerProvider({
		id: "cloud",
		label: m.cloud_calendar,
		signIn: {
			start: async ({ state, redirectUrl }) => ({
				url: authorizeUrl({ state, redirectUrl }),
			}),
			finish: async ({ query, redirectUrl }) => ({
				secrets: await tokensFor(query.code, redirectUrl),
			}),
		},
		calendars: async (account) => calendarsOf(await api(account)),
		changes: async (account, { calendarId, cursor }) =>
			changesOf(await api(account), calendarId, cursor),
		write: async (account, { calendarId, id, uid, event, timeZone }) =>
			save(await api(account), /* … */),
		remove: async (account, { calendarId, id }) =>
			remove(await api(account), calendarId, id),
	}),
);
```

- `fields` are what the form of an account asks for, such as an address or a key; `type: "secret"` is stored encrypted and never shown. `signIn` sends people to the service's own page instead, or afterwards. A provider can have both.
- `start` answers the `https` address of that page, with `state` in it. The service sends people back to `redirectUrl`, which is `<address of the app>/api/v1/plugins/builtin/calendar/sign-in` for every provider: whoever runs the instance registers it with the service. What `finish` answers is stored with the account.
- Every call gets the `account` with its `values` and `secrets`. When a token has run out, call `account.renew(async (secrets) => …)`: it stores the new ones, and only one instance at a time asks the service.
- `changes` answers what changed since `cursor`, or everything without one. Name all events in `all` when the answer is about the whole calendar: those the app knows and you do not name are gone. `known` has the versions the app holds, for a service that cannot report changes.
- An event has the form you prefer: as fields (`event`, `timeZone`, `uid`) or as iCalendar text (`ics`). `write` gets both.
- `event.attendees` names who is invited. The app has sent the invitations, so tell a service that would send its own not to.
- `write` may be repeated when an answer was lost, so find an event by its `uid` before you create a second one. The app's version wins; say `overwritten` when somebody had changed the event at the service.
- Throw an `ActionAbort` with a message of yours when an account cannot be used. Any other error is tried again, and its message may be stored, so leave secrets out of it.
- While your plugin is off, its accounts stay, and what is due is written when it is on again.

### Text from attachments

`builtin:search` finds attachments by their name. An extractor reads the text of some media types, so that they are found by what they say too:

```ts
ctx.plugins.extend("builtin:search", (search) =>
	search.registerExtractor({
		id: "pdf",
		mimeTypes: ["application/pdf"],
		extract: async ({ body, signal }) => textOf(await bytesOf(body), signal),
	}),
);
```

- `extract` runs in a job at system level, once for each file and version of your plugin. The result has the access of the file: whoever may not download it does not find it by its text.
- `mimeTypes` may name a whole kind, such as `image/*`. An extractor that names the type goes before those.
- The administrators limit the size of the files (25 MB) and the time for each of them (60 seconds). `signal` ends when the time is up. The job shares its instance with everything else, so leave heavy work to a service or a worker thread.
- A file that fails is found by its name only. It is tried again with a new version of your plugin, or when an administrator rebuilds the index.
- Of a very long text, the first 250,000 characters count.

### Letting others add to your plugin

`createProviders(ctx.plugins)` keeps what other plugins register with one of your exports. `exportsFor` tells you who calls:

```ts
const shapes = createProviders<Shape>(ctx.plugins);
return exportsFor((caller) => ({
	registerShape: (shape: Shape) => shapes.register(caller, shape),
}));
```

`shapes.list()` and `shapes.get(key)` leave out the plugins that are off. Store the key, `<plugin id>/<id>`, in your settings.

## Caching

`ctx.cache.cached(key, load, { invalidatedBy, ttl })` keeps the result of `load` in the memory of the instance until one of its topics is invalidated, at most for `ttl` (30 seconds without it). `ctx.cache.invalidate(tx, topic)` drops the topic's values on every instance when `tx` commits. Keys and topics belong to your plugin alone.

```ts
const entries = await ctx.cache.cached("entries", loadEntries, {
	invalidatedBy: "feeds",
});
ctx.hooks.after("protocol.publish", () => ctx.cache.invalidate(ctx.db, "feeds"));
```

An `after` handler runs a moment after the change, so a cached value can be that much behind. Never decide with it what someone may read. `load` runs with the rights of a visitor, whoever asks first; use `ctx.asSystem` inside it for more, and then check yourself who may see the value. A key must not contain unchecked input from a request, or a visitor could fill the memory.

## Updating open pages

A page can show a change that somebody else made without being reloaded. The server says that something changed, and the page asks again through its action. The message itself carries no data, so the action stays the one place that decides what a reader sees.

On the server, define a topic in `setup` and report each change in its own transaction. The message is sent when the transaction commits, to the pages on every instance:

```ts
ctx.live.define("poll", {
	params: v.object({ pollId: v.string() }),
	allow: ({ pollId }) => mayRead(pollId),
});

await ctx.db.transaction(async (tx) => {
	await storeVote(tx, pollId, choice);
	await ctx.live.notify(tx, "poll", { pollId });
});
```

In a component, `useLive` runs a function when the topic changes:

```svelte
<script lang="ts">
	import { useLive, usePluginActions } from "@tingbok/plugin-sdk/client";

	const { pollId }: { pollId: string } = $props();
	const actions = usePluginActions("acme:polls");
	let poll = $state();
	useLive("acme:polls/poll", () => ({ pollId }), async () => {
		poll = await actions.poll({ pollId });
	});
</script>
```

Type the topic for your components and those of other plugins, which use it by its full name:

```ts
declare module "@tingbok/plugin-sdk" {
	interface PluginLiveTopics {
		"acme:polls/poll": { pollId: string };
	}
}
```

- **`allow`** runs with the rights of whoever listens (`ctx.actor()`), when they start and again before each message. A topic is for signed-in users unless it is defined with `public: true`.
- **`params`** are a few plain values, 1000 characters at most. They come from the browser, so the schema checks them. `useLive` takes a function when they can change; while it returns `undefined`, the component does not listen.
- **When the function runs:** once the page listens, after each change, and after a lost connection. Changes in quick succession run it once. Each page waits up to a second first, so that not all of them ask at the same moment, and a page that nobody looks at waits until it is visible again.
- **A message can get lost**, and a proxy may not pass on WebSockets. If a page must not miss a change, also ask now and then: often while `useLive(…).connected` is false, rarely while it is true.
- **The time of a message is visible** to everyone who listens. Send none for something that must stay secret, such as a single vote in a secret ballot.
- A page listens to 30 topics at most.

In tests, `host.liveChanges` lists what your plugin reported, and `host.surfaces(id).live` has each topic with an `allow` that you can ask for any reader.

## HTTP routes

`ctx.routes.add({ method, path, … })` answers under `/api/v1/plugins/<namespace>/<name>/<path>`. A `:name` segment is a path parameter. The handler gets the validated input, the transaction and the actor, and also `params` (the path's parameters), `query` (the URL's query, unchecked), `headers` (the request's headers) and `locale` (the language the app speaks to the caller). Its answer is a value, validated against `output` and sent as JSON; `undefined` gives 204; or a `Response` it built itself, which is sent as it is. Use that last form for a file or a conditional answer, such as the calendar feed's `text/calendar` with an `ETag` and `304 Not Modified`. Such a handler answers an unknown secret in its path (a feed token) as `404`, so the answer does not reveal whether the secret exists.

**Who may call it.** `permission` asks for a signed-in user who holds it, `auth: "token"` for an API key, and `auth: "public"` lets anyone in. For a permission that belongs to one protocol or meeting type, name it with `resource`, from the path's parameters. One that does not exist is refused like one the caller may not use.

**What it takes.** `body` says how the body reaches the handler:

| `body` | The handler's input |
| --- | --- |
| `"json"`, or left out | the JSON body, checked with `input`; the query of a GET |
| `"raw"` | the bytes as they were sent (`Uint8Array`) |
| `"form"` | a `FormData` with the fields and files of `multipart/form-data` or `application/x-www-form-urlencoded` |

`"raw"` and `"form"` need `maxBytes`. A larger body gets `413` and is not read to its end. The server's own limit, `BODY_SIZE_LIMIT` (512 KiB unless the operator raises it), holds as well.

**A webhook** checks its signature against the raw bytes, before it parses them:

```ts
import { createHmac, timingSafeEqual } from "node:crypto";

ctx.routes.add({
	method: "POST",
	path: "/hook",
	auth: "public",
	body: "raw",
	maxBytes: 100_000,
	handler: async (bytes, { headers }) => {
		const expected = createHmac("sha256", secret).update(bytes).digest();
		const given = Buffer.from(headers.get("x-signature") ?? "", "hex");
		if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
			return new Response(null, { status: 401 });
		}
		await ctx.jobs.enqueue("message", JSON.parse(new TextDecoder().decode(bytes)));
	},
});
```

The handler acts for a visitor. Do the work in a job, or in `asSystem` or `asUser` once the signature is right.

**Posts of forms.** The app refuses a form, a plain text or a body without a type from another website, so that no page can post in a visitor's name. The servers of other services send no `Origin` header. Such a request reaches a route with `auth: "public"` or `"token"`, and it never counts as a signed-in user, even with a session cookie. A route with a `permission` refuses it.

## Files

**Files of protocols.** `ctx.attachments` works with the attachments of a protocol, for whoever your code acts for:

| Call | Does | A user needs |
| --- | --- | --- |
| `list(protocolId)` | lists the attachments by name; internal ones only for who may read them | `core:protocol.read` |
| `read(protocolId, attachmentId)` | an attachment with its content as a stream | `core:protocol.read`, for an internal one `core:protocol.read-internal` |
| `add({ protocolId, name, access, mime, body })` | adds one, from bytes or a stream; with `renameIfTaken` under another name when this one is taken | `core:attachment.upload` |
| `remove(protocolId, attachmentId)` | removes one | `core:attachment.upload` |

At system level `add` and `remove` need `protocolAccess: ["attachments"]` in the manifest. For everybody, the admin's limits for size and types hold, the hooks run, and a published protocol keeps its attachments as they are. A refusal is an error whose `body.code` says why, such as `attachment-name-taken` or `attachment-too-large`.

**Your plugin's own files** are in `ctx.storage`, under keys you choose: `put`, `get` for the whole file, `read` for a stream, `list({ prefix, after, limit })` page by page, and `delete`. No other plugin sees them, and nothing checks who asks: that is up to you.

Both streams go into a `Response` as they are, so a large file never has to fit in memory. Read a stream to its end, or cancel it.

```ts
handler: async (_input, { params }) => {
	const file = await ctx.attachments.read(params.protocol, params.file);
	if (!file) return new Response(null, { status: 404 });
	return new Response(file.body, {
		headers: {
			"content-type": file.mime,
			"content-disposition": "attachment",
		},
	});
},
```

## Environment variables

A plugin declares the variables it reads in its manifest, each with a Valibot schema for its value: `env` for plain variables and `secrets` for confidential ones.

```ts
env: {
  MYORG_BUDGET_LIMIT: v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(1)),
  MYORG_BUDGET_ALLOW_PRIVATE: outboundAllowList,
},
secrets: {
  MYORG_BUDGET_TOKEN: v.pipe(v.string(), v.minLength(20)),
},
```

The host reads each variable as text, trimmed, or undefined when it is unset or empty, and checks it with the schema when the app starts. A schema that accepts `undefined` makes the variable optional, and one that does not makes it required. A problem stops the start and names the variable, as a host variable does. `ctx.env` gives the plugin the schema's output, so the example above gives a number for the limit. A secret is read as the host's secrets are: the variable, a file named in `NAME_FILE`, or a mounted secret in the secrets directory, and its schema checks the value read. A name is upper case, does not end in `_FILE`, and has one owner: the build refuses a name that another plugin or the host already declares.

An outbound allow-list is `outboundAllowList` from the SDK, a schema whose output is the parsed policy of ADR 0067. A plugin has at most one, and `ctx.http` applies it, so a private address is reached only when the operator names its host there; a plugin without one gets no private address and no plain HTTP. The calendar's `CALDAV_ALLOW_PRIVATE` and the printers' `PRINTER_ALLOW_PRIVATE` are declared this way.

`defineServer` takes the manifest, and `ctx.env` is typed by it: each name has the type of its schema's output, and a name the manifest does not declare is a type error:

```ts
// server.ts
import manifest from "./manifest.ts";

export default defineServer({
  manifest, // ctx.env.MYORG_BUDGET_LIMIT is a number
  actions,
  setup: (ctx) => { /* … */ },
});
```

A manifest without variables gives `ctx.env` no names.

## Programs

Some work needs a program that cannot be bundled, such as a converter. Name it in the `tingbokPlugin` block of your `package.json`, with an archive for each platform the app's image is built for:

```json
"tingbokPlugin": {
	"id": "acme:convert",
	"manifest": "./manifest.ts",
	"server": "./server.ts",
	"binaries": {
		"convert": {
			"linux-x64": {
				"url": "https://example.org/convert/2.1/convert-2.1-linux-amd64.tar.gz",
				"sha256": "<64 hexadecimal digits>",
				"file": "convert-2.1/bin/convert"
			},
			"linux-arm64": {
				"url": "https://example.org/convert/2.1/convert-2.1-linux-arm64.tar.gz",
				"sha256": "<64 hexadecimal digits>",
				"file": "convert-2.1/bin/convert"
			}
		}
	}
}
```

- **It is fetched when the app is built**, by the image builder and by `npm run dev`, never while the app runs. Only images with your plugin contain it. A build stops when the archive has another digest, or when you name none for its platform.
- **The archive** is a `.tar.gz` at an `https:` address whose content never changes. Only `file` is taken from it, so the program must not need other files of the archive, and it must run in the app's image, which is a slim Debian: prefer a statically linked one.
- **Start it by its path:** `ctx.binaries.path("convert")`. Ask in `setup`: when the program is missing, your plugin does not start, and its page in the administration says why.
- **Treat it as a guest.** Give each run a time limit, a memory limit and an empty environment, let only a few run at the same time, and pass no text on the command line, where every process can read it.
- **In tests**, `fetchBinaries` of `@tingbok/plugin-sdk/tooling` fetches the programs of `readPluginPackage(folder)` into a cache folder, and `createTestHost({ binaries: { "acme:convert": paths } })` hands them to the plugin.

## Loading components on demand

The client entries of all enabled plugins run on every page of the app. A component that `client.ts` imports directly is therefore downloaded everywhere, also where nobody sees it. Wrap it in `lazy`, and the browser loads it when a page first shows it:

```ts
// client.ts
import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";

const PollPage = lazy(() => import("./PollPage.svelte"));

export default defineClient(({ ui }) => {
	ui.route("/polls/:id", PollPage, { title: m.title });
});
```

- **Use it for every component that you register**: pages, slots, widgets, views, overrides and settings. It takes the same props and bindings as the component itself, and the server renders it too, so a page still works without JavaScript.
- **Keep `client.ts` small.** What it imports itself is on every page. Put names and small functions that it shares with a component into a file of their own, away from validation schemas and large libraries.
- **In a component test**, wait for the content (`await expect.element(…)`) instead of reading the page right after `render`. The components must be compiled as in the app: `svelte({ compilerOptions: { experimental: { async: true } } })` in your `vitest.config.ts`, as in the template.
- **`bind:this` does not reach the component** behind `lazy`.

## Slots

`ctx.ui.slot(name, component, { order, when })` in `defineClient` adds a component of yours to a place in the app. Several plugins can use the same slot; `order` sorts the entries, and `when` is a function that hides yours while it answers `false`. Slots are client components: they need JavaScript, and they load their data through your actions. The type `SlotProps` of the SDK lists every slot with its props, and `SlotComponent<"protocol.sidebar">` is the type of a component for one.

| Slot | Where | Props |
| --- | --- | --- |
| `nav.main` | the search field of the navigation, for signed-in users | none |
| `nav.user` | the menu of the signed-in user, before "Sign out" | `Item`: render each entry with it (`<Item href="…">…</Item>`), so it works with the menu's keys. The slot is rendered for wide and for small screens, so avoid fixed ids |
| `dashboard.widget` | a section of the start page (also `ctx.ui.dashboardWidget`) | none |
| `protocol.header` | below the title of a protocol's page | `protocolId`, `typeId`, `status`, `canEdit`, `canReadInternal` |
| `protocol.downloads` | after the download links of a protocol's page and of its public page | `protocolId`, `typeId`, `slug`, `status`, `canReadInternal` (never on the public page) |
| `protocol.sidebar` | beside the text of a protocol's page, below it on small screens, with the editors and with the read-only view | as `protocol.header`, and `editing`: whether the editors are open |
| `protocol.toolbar` | the actions above the text of a protocol's page | `protocolId`, `hasInternal`, `canEdit` |
| `protocol.footer` | the end of a protocol's page, with the editors and with the read-only view | as `protocol.header` |
| `protocol.view.footer` | directly below the read-only view | `protocolId`, `typeId`, `status`, `canEdit`: here whether the reader holds `core:protocol.edit`, whatever the status |
| `editor.toolbar.insert` | the toolbar of the visual editor after the Insert menu, and the start of the source editor's | `protocolId`, `editor` (`visual` or `source`), `canEdit`, `Tool`, `insert` |
| `editor.toolbar.extra` | the end of both toolbars | as `editor.toolbar.insert` |
| `agenda.item.actions` | below the heading of each agenda item, in the read-only view and in the editors' preview (not in its public version) | `protocolId`, `anchor` (as `ctx.protocols.appendToItem` takes it), `title`, `canEdit` |
| `block.actions:<lang>` | below a block of that type in the editors' preview | `protocolId`, `lang`, `source`, `attributes`, `body` |
| `type.form.section` | a section of the meeting type form | `TypeFormSectionProps` |
| `settings.admin`, `settings.user` | your section of the administration and of the user's settings (use `ctx.ui.settingsPanel`) | none |
| `settings.widget:<name>` | the control of a setting (use `ctx.ui.settingWidget`) | `SettingWidgetProps` |
| `docs.sidebar` | the end of the documentation's sidebar | none |
| `public.header` | the header of the public pages | none |

- **The rights are for display only.** `canEdit` and `canReadInternal` tell you what to show. Your actions check the rights again.
- **Show nothing when there is nothing to show.** A reader without internal access sees the sidebar of a published protocol too. When your panel has nothing for them, render no element at all; the app hides the sidebar and an agenda item's actions when they are empty.
- **Downloads are plain links** (`<A standalone href="…">`) to a [route](#http-routes) of yours. Both pages are rendered on the server and work without JavaScript, so load nothing in the component.
- **Toolbar buttons** use the `Tool` you are given, so they look like the others and take part in the arrow keys: `<Tool label={m.add()} disabled={!canEdit} onclick={() => insert(text)} />`. `pressed` makes it a switch. `insert` puts Markdown as a block of its own after the block the cursor is in, and does nothing while the text is read-only.

**Icons.** Wherever the SDK takes an `icon` (a navigation entry, a search result or badge, an entry of the Insert menu), it is either a name of the SDK's set (`archive`, `calendar`, `check`, `clock`, `file-text`, `gavel`, `list-checks`, `note`, `paperclip`, `pin`, `plus`, `square-check`, `square-pen`, `star`, `user`, `users` and others, see `icons` in `@tingbok/plugin-sdk/ui`) or the path data of your own drawing for a 16 × 16 view box, such as `"M2 2h12v12H2z"`. An unknown name draws nothing. An icon never carries the meaning alone. Your own components draw one with `<Icon name="star" />`.

**Repeating dates.** `@tingbok/plugin-sdk/recurrence` has the rules the app understands, a subset of RFC 5545: `parseRule` and `formatRule` read and write them, `parseRecurrence` checks a rule with its start, and `firstOccurrences`, `nextOccurrences` and `occurrencesBetween` give the dates as wall-clock values. `<RecurrenceBuilder bind:form />` lets people put a rule together; `newRecurrenceForm` and `formFromRecurrence` make its `form`, and `recurrenceFromForm` answers the rule. Leave its start out with `startFields={false}` when your form has one of its own, and pass its changes to `moveRecurrenceForm`.

## Replacing parts of the app

`ctx.ui.override(name, component)` replaces a component of the app with yours. The type `ReplaceableProps` of the SDK lists the components and their props:

| Component | What it is | What yours must render |
| --- | --- | --- |
| `ProtocolHeader` | the title of a protocol's page with its status, and the badges of the plugins | the `title` as the page's one `h1`, and the status |
| `ProtocolRow` | a row of the protocol list | one `TableRow` with four cells: the date, the protocol (a link to `href`), its type and its status |

Your component gets the same props, and the component it replaces as `Original`. Add to the original where you can, because overrides of several plugins then work together (the plugin that loads last is outermost):

```svelte
<script lang="ts">
	import type { OverrideProps } from "@tingbok/plugin-sdk";

	const { Original, ...props }: OverrideProps<"ProtocolHeader"> = $props();
</script>

<Original {...props} />
<p>{m.signed_by({ count: 2 })}</p>
```

An override is rendered on the server too, so it must work without JavaScript. The buttons and links of a protocol's page (start, compile, publish, versions, downloads) are not part of the header, so an override cannot remove them. For something that only adds to a page, a slot such as `protocol.header` is simpler.

## Showing your blocks to readers

`ctx.ui.render(lang, component)` draws a block type in the editors' preview. On the read-only page of a protocol and on its public page, the block is drawn by a second component, the view. These pages work without JavaScript, so the view is rendered on the server, with data that your server entry loads first:

```ts
// client.ts
ui.render("poll", PollEditor, { view: PollView });

// server.ts
ctx.views.define<PollData>("poll", {
	load: async ({ protocolId, blocks }) => {
		const results = await resultsOf(protocolId);
		return blocks.map(({ attributes }) => results.get(String(attributes.id)) ?? {});
	},
});
```

```svelte
<!-- PollView.svelte -->
<script lang="ts">
	import type { BlockViewProps } from "@tingbok/plugin-sdk";
	import type { PollData } from "./types.ts";

	const { attributes, body, data }: BlockViewProps<PollData> = $props();
</script>
```

- **`load` runs once per page and block type**, with all blocks of that type, and answers a list with one entry per block, in the same order. Keep it to a few queries: the page waits for it, for three seconds at most.
- **It runs for whoever reads the page**, so `ctx.protocols` and other plugins' exports answer for that reader. The public page is the same for everybody, so there it always runs for an anonymous visitor, also when somebody is signed in. Under `ctx.asSystem` you decide yourself what the reader may see.
- **What it answers is sent to the browser**, also the parts your view does not show. Answer plain data and Temporal values.
- **`version` says which text is shown.** In the `public` one, blocks inside internal parts are missing. A reader with internal access can open both.
- **A view shows, it does not edit.** It gets no `source`. Do not load anything through actions, because nothing is there without JavaScript and an anonymous visitor may call none. Link to a page of yours only when the reader may open it.
- **Without a view, or when the loader fails, takes too long or answers the wrong number of entries**, the page shows the type of the block, its fields and its text. The failure is in the server's log. A view that needs no data needs no loader; `data` is then `undefined`.
- **Test it** with `host.surfaces(id).views` of the test kit, for a reader without rights too. The conformance suite checks that a visitor gets no internal text from a loader, and that every loader belongs to a block type of your manifest.

## Opening your own pages to other plugins

Your pages and cards can have slots and replaceable components too. Declare them in the manifest, type their props, and render them with the components of the SDK:

```ts
// manifest.ts
slots: [{ name: "entry.actions" }],
components: [{ name: "EntryRow" }],

// types.ts
declare module "@tingbok/plugin-sdk" {
	interface PluginSlots {
		"acme:budget/entry.actions": { entryId: string };
	}
	interface PluginComponents {
		"acme:budget/EntryRow": { entryId: string; amount: string };
	}
}
```

```svelte
<script lang="ts">
	import { Replaceable, Slot } from "@tingbok/plugin-sdk/client";
	import EntryRow from "./EntryRow.svelte";
</script>

<Replaceable key="acme:budget/EntryRow" component={EntryRow} props={entry} />
<Slot name="acme:budget/entry.actions" props={{ entryId: entry.entryId }} />
```

Another plugin uses them like those of the app: `ctx.ui.slot("acme:budget/entry.actions", Action)` and `ctx.ui.override("acme:budget/EntryRow", Row)`. It imports your `types.ts` for the props and declares your plugin as an optional dependency. What it adds is left out while your plugin is disabled or outside the range it declares.

- **Names** are `<plugin id>/<name>`: a slot is written like a hook point, a component starts with a capital.
- **They are part of your public API.** Removing one needs a new major version (before 1.0 a minor one), which the version check finds. It does not see a change of the props, so raise the version yourself.
- **`npm run plugin:versions`** (`tingbok-plugin check` in your own repository) warns of a declared slot or component that no markup renders. In development, the browser's console names a slot or component that is used and not declared.
- **Pass ids rather than data.** A component of another plugin then asks your exports or actions, which check the rights of its user.

## Extending the editors

`ctx.ui.editor.extension({ visual, source })` adds to the visual editor, the source editor or both. Each part is a module of its own with a function as its default export. The app loads it when an editor of that kind opens, so the editor libraries are not on every page:

```ts
// client.ts
ui.editor.extension({
	visual: () => import("./visual.ts"),
	source: () => import("./source.ts"),
});
```

```ts
// visual.ts
import {
	pmKeymap,
	type VisualEditorSetup,
} from "@tingbok/plugin-sdk/editor";

const setup: VisualEditorSetup = ({ announce }) => ({
	plugins: [
		pmKeymap.keymap({
			"Mod-Shift-y": () => {
				announce(m.done());
				return true;
			},
		}),
	],
});
export default setup;
```

- **Import the libraries from `@tingbok/plugin-sdk/editor`** (`pmState`, `pmView`, `cmState`, `cmView` and others), and only in these modules. ProseMirror and CodeMirror compare classes, so a second copy of them does not work. In a repository of its own, the plugin installs them as development dependencies for its types and tests: `@tiptap/pm` and `@codemirror/autocomplete`, `commands`, `language`, `lint`, `state` and `view`, because this entry needs all of them. The build of the app always uses the app's copies of the SDK and its peers, never the plugin's.
- **The setup function gets** `protocolId`, `locale`, `timeZone`, `isReadOnly()` (ask each time, it changes), `announce(message)` for screen readers, `actions(id)` for the actions of your plugin (as `usePluginActions` gives them to a component) and, in the visual editor, `setField(getPos, key, value)`, which writes a field of the block a node view shows.
- **The visual part returns** `plugins` (ProseMirror plugins: keys, decorations, state of your own) and `nodeViews` (your own view of a block type, by its `lang`, in place of the generated form).
- **The source part returns** a CodeMirror extension. It comes after the app's own, so wrap it in `cmState.Prec` when it must come first.
- **The Markdown text is the document.** An extension cannot add node or mark types, and a ProseMirror plugin with `appendTransaction` or `filterTransaction` is refused. To change the text, dispatch a transaction on the view; it is written into the text like the user's own edits, and the app's undo takes it back. The view is then drawn from the text again, so your plugin's `apply` sees the change first and the metadata you set for your plugin after it. A change that is refused, such as one of a locked agenda, arrives without metadata.
- **An extension that cannot be loaded or added is left out**, with an error in the browser's console, and the editor works without it. A plugin that fails later, while somebody types, is not caught, so test it.

`ctx.ui.editor.fieldWidget(lang, field, component)` replaces the control of one field in the form the visual editor shows for a block type, yours or another plugin's. The component gets `FieldWidgetProps`: give your input the `id`, so that the form's label names it, show `value`, and call `onchange` with the new one (`undefined` removes the field). The value comes from the text, so it can be of any type. When the component fails, the form shows its own control.

## Navigation availability

`ctx.availability.define(name, predicate)` in `defineServer` declares a yes-or-no answer for the signed-in user. The predicate runs for that user, gets them as its argument (`{ kind, id? }`), and runs on every request of the app, so keep it cheap; a predicate that throws, or does not answer `true`, counts as unavailable. The client reads its own answer with `ctx.availability(name)` in `defineClient` and passes it as the `when` of a `ui.navItem`. The answer key is `<plugin>/<name>`; visitors get no answers, and an unknown name is unavailable. The printer's jobs link is the example.

## Datasets

A plugin that keeps data about people, protocols or meeting types describes each of its data sets with `ctx.datasets.register(definition)` in `defineServer`. Retention, the bulk export, the import and the person export work through these descriptions and never read your tables. The key is `<plugin>/<name>`, and `name` is a lowercase word.

```ts
datasets.register({
	name: "notes",
	label: m.dataset_notes,
	owners: ["person", "protocol"], // the kinds its records can be listed by
	schemaVersion: 1, // raise it when the shape of `data` changes
	schema: v.object({ title: v.string(), author: v.nullable(v.string()) }),
	list: async ({ limit, cursor, owner, olderThan }, { db }) => ({ refs, cursor: next }),
	export: async (ids, { db }) => records,
	purge: { effect: "delete", run: async (ids, { db, actor, dryRun }) => purgedIds }, // optional
	import: async (records, { db, actor, dryRun }) => ({ created, updated, unchanged, errors }), // optional
	disclose: async ({ data }, { db, subject }) => ({ data, others: 0, internal: 0 }), // optional
	summarize: ({ data }, options) =>
		summarySection(m.note({}, options), [[m.note_title({}, options), data.title]]), // optional, Markdown
	title: (record) => record.data.title, // optional, a short name for lists
});
```

- A **record** is `{ id, at, owners, createdAt?, updatedAt?, data }`. `at` is the instant its age is measured from, and you document what it means for your dataset (a meeting date, the last activity, a sending time). `owners` lists the ids of what it belongs to, by kind: `person`, `protocol`, `meetingType` or `user` (the id of an account). `data` holds JSON values only and matches `schema`. The schema is the documented shape of the export.
- **`list`** answers one page of references (`{ id, at, owners }`), at most `limit` (1 to 1000), and a `cursor` when there are more. It keeps to the query: only the given owner's records, and only records whose `at` is earlier than `olderThan`.
- **`export`** answers the records of the ids it is given and leaves out unknown ids.
- **`purge`** applies its effect and answers the ids it changed. `delete` removes the records. `forget` removes the personal data, after which a record is no longer listed for its person, and needs the owner kind `person`. An id already purged is skipped.
- **`import`** creates or updates records whose data the host has already validated. Importing the same records again reports them as `unchanged`. A record you cannot import is an error with an `I18nKey` reason.
- Every handler gets `db`, a transaction on your own connection, and is idempotent. For a **dry run** the host runs your handler as for real and rolls the transaction back. `dryRun` is `true` then, so skip what happens outside the database (stored files, enqueued jobs).

**The data export** of the administration area writes every dataset of the running plugins to `data/<ns>.<name>/<dataset>.jsonl`, one record per line, for admins only. Never put a password, a token or another secret into `data`. Data that is rebuilt from the protocols' text (a projection) is not exported: set `bulkExport: false` on its dataset. The dataset is still worth having, because it shows which people the data names.

**The export of a person's data** (on the person card of the People plugin) asks every dataset with the owner kind `person` or `user` for the records of one person. The file is given to that person, so the dataset decides what may be in it:

- **`disclose(record, { db, subject })`** answers `{ data, others, internal }`. `subject` holds every id of the person (`person` and `user`). Remove everything that names someone else and count it in `others`. It runs for the user who exports: remove text they may not read (ask `ctx.access.canReadInternal`) and count it in `internal`. The data must still match `schema`, so make a field you may remove nullable. A dataset without `disclose` is named as not included, and its records are never passed on.
- **`summarize(record, options)`** gets the disclosed record and answers Markdown for the person. Pass `options` (`locale` and `timeZone`) on to your message functions. `summarySection(title, fields)` from the SDK writes a heading and one line per field, leaves out empty values and escapes the text.

**Retention** offers rules by age for every dataset with a `purge`, so think about `at` and the effect. A dataset with the owner kind `meetingType` gets rules per meeting type. A record that lists a protocol under a legal hold is not purged, and a person whom a dataset lists as an owner is not forgotten by a rule.

**Calling the datasets of others.** A plugin that works on the data of core and of other plugins declares `datasetAccess` in its manifest: `"read"`, or `"purge"` for reading and purging. Admins see it on the plugin page. Then `ctx.datasets` has these calls; without the declaration they throw a `DatasetAccessError`:

- `all()` lists the datasets of core (`core/<name>`) and of the running plugins, with what each supports.
- `list(key, query)` and `export(key, ids)` answer references and records.
- `titles(key, ids)` answers a short name per record: the dataset's `title`, or the id.
- `disclose(key, { ids, subject, locale, timeZone })` answers the records of these ids as the subject may get them, with `others`, `internal` and the `summary`. It leaves out records that do not belong to the subject and throws for a dataset without `disclose` (`discloses` in `all()`).
- `purge(key, { ids, dryRun })` answers the ids that were changed. The host writes an audit entry for a purge that changed something.

Each call has a transaction of its own on the connection of the dataset's owner. It is never atomic with your own writes, so make every step repeatable.

The host checks what a handler answers: a reference outside the query, an exported id it did not ask for, or data that does not match the schema is an error in the plugin.

**Testing.** `host.datasets` calls your datasets through the same runner the application uses. `datasetChecks` gives one set of checks per dataset. `setup` builds a fresh host with records written for each check, some older than `cutoff` and some not, and for each owner kind an owner of some of the records:

```ts
for (const check of datasetChecks({
	dataset: "acme:budget/notes",
	setup: async () => ({ host: await freshHostWithNotes(), cutoff, owners: { person: "p-1", protocol: "r-1" } }),
})) {
	it(check.name, check.run);
}
```

They check paging without repeats, the age and owner filters, the export against the schema, that dry runs change nothing and report the real run, the purge effect and a second purge, and that an export imports back unchanged.

## Everything the context offers

An overview to find things by; the declarations in the SDK describe each call exactly. What needs the rights of a caller answers for [whoever your code acts for](#whose-rights-your-code-has), "they" below.

**On the server**, in `setup(ctx)` of `defineServer`:

| Member | Use |
| --- | --- |
| `ctx.id`, `ctx.version` | your plugin's ID and version |
| `ctx.config` | facts about the instance, such as `baseUrl` |
| `ctx.env` | your [environment variables](#environment-variables), as their schemas read them |
| `ctx.logger` | the log, by level (`info`, `warn`, `error` and others); never write secrets or personal data |
| `ctx.actor`, `ctx.asSystem`, `ctx.asUser`, `ctx.asAnonymous` | [whose rights your code has](#whose-rights-your-code-has) |
| `ctx.permissions.allows` | whether they hold a permission; with `resource: { protocolId }` or `{ typeId }` for one protocol or meeting type, which permissions such as `core:protocol.create` need |
| `ctx.access.canRead`, `ctx.access.canReadInternal`, `ctx.access.canEdit` | what they may do with a protocol |
| `ctx.db` | your own tables, with Drizzle; core's tables are out of reach |
| `ctx.settings.global`, `ctx.settings.user`, `ctx.settings.type` | your settings for the instance, a user and a meeting type, each with `get()` and `set(patch)` |
| `ctx.actions.define` | an action your components call, declared in `actions.ts` with its schemas |
| `ctx.routes.add` | an [HTTP route](#http-routes) |
| `ctx.jobs.define`, `ctx.jobs.enqueue`, `ctx.jobs.cancel` | work in the background, on any instance. With a `key` a job waits only once, `startAfter` delays it, and a job that fails runs again, so write it to be repeatable. Each failure is in the log of the instance, with the name of the job |
| `ctx.hooks.before`, `ctx.hooks.after`, `ctx.hooks.wrap`, `ctx.hooks.resolve`, `ctx.hooks.collect` | handlers for the [hook points](#core-hook-points) of the app and of other plugins |
| `ctx.hooks.defineHook`, `ctx.hooks.run` | define a hook point of your own, and run its handlers |
| `ctx.events.define` | an event of yours; `emit(tx, payload)` on what it returns sends it when the transaction commits, also to webhooks |
| `ctx.audit.write` | an entry in the audit log, in your transaction |
| `ctx.cache.cached`, `ctx.cache.invalidate` | [a cache](#caching) that every instance clears together |
| `ctx.rateLimit.consume` | counts a request under a key, across all instances, and says whether it is within the limit |
| `ctx.storage.put`, `ctx.storage.get`, `ctx.storage.read`, `ctx.storage.list`, `ctx.storage.delete` | [files of your own](#files) |
| `ctx.attachments.list`, `ctx.attachments.read`, `ctx.attachments.add`, `ctx.attachments.remove` | the [files of protocols](#files) |
| `ctx.secrets.seal`, `ctx.secrets.open` | encrypt a value before you store it, such as a password, and decrypt it. `scope` names the place it belongs to |
| `ctx.http.fetch` | requests to other servers: only `https:` and public addresses, unless an environment variable of yours allows more |
| `ctx.binaries.path` | the path of a [program](#programs) that comes with your plugin |
| `ctx.plugins.get`, `ctx.plugins.version`, `ctx.plugins.satisfies`, `ctx.plugins.extend` | [other plugins](#protocols-access-and-other-plugins): their exports, their version, and registering with them |
| `ctx.users.get`, `ctx.users.list`, `ctx.users.search`, `ctx.users.withGroups` | the accounts: one, all page by page, by a part of the name, and those in SSO groups |
| `ctx.auth.localeOf` | the language a user has saved |
| `ctx.auth.confirmedUntil` | until when the user has [confirmed that it is them](#asking-for-a-fresh-sign-in), by signing in again |
| `ctx.types.readable`, `ctx.types.readers` | the meeting types they may read, and at system level who may read one |
| `ctx.protocols.get`, `ctx.protocols.getBySlug`, `ctx.protocols.getType` | a protocol without its text, by its ID or by the last part of its address, and a meeting type |
| `ctx.protocols.find`, `ctx.protocols.listIds` | protocols by type, status and date, and the IDs of all, page by page |
| `ctx.protocols.readText`, `ctx.protocols.readTree`, `ctx.protocols.readAgenda` | the Markdown text, the parsed text with the `access` of each part, and the agenda items. The first two take `version: "public"` or `"internal"` |
| `ctx.protocols.edit`, `ctx.protocols.editFrontMatter`, `ctx.protocols.editBlocks`, `ctx.protocols.appendToItem`, `ctx.protocols.issueIds`, `ctx.protocols.create`, `ctx.protocols.changeStatus`, `ctx.protocols.publish`, `ctx.protocols.unpublish`, `ctx.protocols.deletePlanned` | [changing protocols](#changing-protocols) |
| `ctx.protocols.exportPdf`, `ctx.protocols.exportHtml`, `ctx.protocols.readStoredExport` | the PDF of a protocol or of one block (`stored` says whether it is the file kept at publishing), the page it is printed from as HTML with embedded images, and a file you added at publishing |
| `ctx.text.toPlainText` | Markdown without its syntax, as the search reads it |
| `ctx.identity.assign` | gives your blocks their numbers when a protocol is compiled |
| `ctx.views.define` | the data of [your blocks for readers](#showing-your-blocks-to-readers) |
| `ctx.live.define`, `ctx.live.notify` | [updating open pages](#updating-open-pages) |
| `ctx.rules.fire` | starts the [rules](#rules-of-meeting-types) that wait for one of your triggers |
| `ctx.datasets.register`, and with `datasetAccess` `ctx.datasets.all`, `ctx.datasets.list`, `ctx.datasets.export`, `ctx.datasets.titles`, `ctx.datasets.disclose`, `ctx.datasets.purge` | [datasets](#datasets): yours, and those of every plugin |
| `ctx.availability.define` | answers for the `when` of a [navigation entry](#navigation-availability) |
| `ctx.time.getTimezone`, `ctx.languages` | the time zone of a protocol, a meeting type or a user, and the languages of the instance |
| `ctx.seo.site`, `ctx.seo.indexing`, `ctx.seo.registerSitemapSource` | the name of the site, whether search engines may list a page, and your public pages for the sitemap |

**In the browser**, in the setup of `defineClient`:

| Member | Use |
| --- | --- |
| `ctx.id`, `ctx.version`, `ctx.plugins.get`, `ctx.plugins.version`, `ctx.plugins.satisfies` | as on the server; the exports are those of the other plugin's `client.ts` |
| `ctx.ui.route` | a page under `/x/<ns>/<name>/…`, or with `public: true` one under `/p/x/…` for everybody |
| `ctx.ui.navItem` | a link in the navigation, with an icon and a condition. `href` is a path of the app, so your own page is `/x/<ns>/<name>` |
| `ctx.ui.slot`, `ctx.ui.override` | add to the [slots](#slots) of pages, and [replace parts](#replacing-parts-of-the-app) |
| `ctx.ui.render` | shows your blocks in the preview, and with `view` to [readers](#showing-your-blocks-to-readers) |
| `ctx.ui.editor.extension`, `ctx.ui.editor.fieldWidget` | [extend the editors](#extending-the-editors), and draw a field in the form of a block |
| `ctx.ui.settingsPanel`, `ctx.ui.settingWidget` | a section on the settings page of users or admins, and a control for the [settings forms](#settings-forms) |
| `ctx.ui.dashboardWidget` | a box on the start page |
| `ctx.availability` | the answer of a predicate of your server, for `when` |

Components use the helpers of `@tingbok/plugin-sdk/client` instead of the context: `usePlugin`, `usePluginAccess` and `usePluginVersion` for other plugins, `usePluginActions` for the actions of the server, `useLive` for changes, and `Slot` and `Replaceable` for pages others can add to.

**Pages are rendered on the server first**, where no action can be called: a call there ends in an error page. Load what a page shows in `onMount`, as handlers and `$effect` also run in the browser only. For a form that works without JavaScript, name an action under `pages` in `defineServer`: the server runs it with the query of the URL and hands the answer to the page as `data`. Several fields with one name, such as ticked boxes, arrive as one text with commas. A visit without a query runs nothing, unless you name a second action as `initial`, for example for the choices of the form: `pages: { "/": { load: "query", initial: "filters" } }`.

## Signatures

The SDK takes one options object instead of three or more positional arguments, so a parameter can be added later without breaking a call. A call names what it passes, for example `ctx.protocols.editFrontMatter({ protocolId, key, change })` and `ctx.permissions.allows({ permission, resource })`. Two positional arguments are used only when both are required and of different kinds, such as a name and a payload.

## Settings forms

The host renders each settings scope from its schema. A value is normally unset when its field is blank, and the schema's default then applies. Two cases need more than a blank:

- An optional boolean or list with `v.metadata({ inherit: true })` can be left unset, for a setting that overrides another scope only when someone chooses to. A boolean then offers "As the default", "On" and "Off"; a list has a checkbox for giving an own value, which may be empty.
- A nullable number also offers "Switched off", which stores `null`. Blank still means unset.

**A value per language.** `perLanguage(v.string())` holds a text for each language, `perLanguage(v.object({ … }))` several fields. The form shows them once for every language of the instance and stores only what somebody filled in, as `{ en: …, fr: … }`. Which language to use when one is missing is up to you.

**A control of your own.** `v.metadata({ widget: "acme:quorum/room" })` on a text shows the component you register with `ctx.ui.settingWidget("acme:quorum/room", RoomField)`, in the settings of plugins and in the rules of a meeting type. It gets `SettingWidgetProps`. Other plugins can name it too; while your plugin is off, the field is a plain text.

## Public API and versions

A plugin's `version` describes its public API: the exports of its server and client entries, its actions and their permissions, its events, permissions, hook points, frontmatter keys, syntax contribution and settings keys. `api.snapshot.json` next to `package.json` records it.

- Removing or changing a part of the API is a **major** bump, from 1.0 on.
- Adding a part is a **minor** bump.
- A fix that changes no part of the API is a **patch** bump, which the check does not require.
- **Before 1.0 (0.x), any change may break dependents**, as SemVer allows in the development phase. The check still asks for a minor bump for each change, so the version shows that something changed. Moving to 1.0.0 is the author's decision, and the rules above apply from then on.

**Deprecation.** From 1.0 on, mark a member `@deprecated` in the release before you remove or change it, and say what replaces it. The check then accepts the removal without comment. Removing a member that was not marked first is still accepted (the major bump is what matters), but `plugin-versions` and `tingbok-plugin check` print a warning. Only exports can be marked this way for now; `@deprecated` on an export is read from its declaration, so it works for a value you return from `setup` as well as a value declared as an export. A hook point or a permission in the manifest takes `deprecated: true`, and a settings key takes `v.metadata({ deprecated: true })` in its schema. The snapshot lists them in the same `deprecated` list, and marking them needs no bump either.

From the host checkout, write the snapshot after a change, and commit it in the plugin repository:

```sh
node scripts/plugin-versions.ts --plugin ../budget --write
```

Then check the plugin, from its folder:

```sh
npx tingbok-plugin check --host ../tingbok
```

Besides the folder checks, this verifies that the manifest's `apiVersion` admits the host's SDK, that the snapshot is up to date, and that the version follows the plugin's newest release tag (`vX.Y.Z`, or `<subfolder>/vX.Y.Z`). `BASE=<commit or tag>` compares with another commit, for example on a maintenance branch. Without a release tag the plugin counts as new, so CI must fetch the tags. The check also warns of a hook point that the manifest declares and your code never fires.

Routes and jobs are not part of the snapshot. A type is compared as TypeScript prints it, so renaming a type alias counts as a change. The snapshot generator runs `setup` once with stub services: use the database and other host services in actions and handlers, never while `setup` runs.

The built-in plugins of this repository follow the same rules, with `npm run plugin:api` and `npm run plugin:versions` (the `plugin-versions` job in CI).

## Releasing a plugin

A release is a git tag `vX.Y.Z` whose manifest `version` is `X.Y.Z`.

1. Set the version in `manifest.ts`, following the rules above, and write the snapshot.
2. Run `npm test` and `npx tingbok-plugin check --host ../tingbok`.
3. Commit, tag `vX.Y.Z` and push both.
4. Describe the changes in the notes of a GitHub Release for the tag; that is the plugin's changelog.

Operators pin the tag.

**Several plugins in one repository.** Give each plugin a folder with its own `package.json`, `package-lock.json` and version, and tag its releases `<subfolder>/vX.Y.Z`, for example `budget/v1.2.0` for the folder `budget`. Operators still write `github.com/acme/plugins/budget@v1.2.0`: the image builder and the update check look for the subfolder's tag first, then for the repository's tag `v1.2.0`. A repository that releases all its plugins together can keep using plain `vX.Y.Z` tags. If the repository is an npm workspace, write each lockfile with `npm install --package-lock-only --workspaces=false` in the plugin's folder, because npm otherwise records the plugin only in the root lockfile. Push the tags one at a time when a workflow should run for each: GitHub starts none for more than three tags pushed at once.

**Publishing to npm** as well is optional. npm never publishes `package-lock.json`, so the package needs a copy of it as `npm-shrinkwrap.json`; remove `"private": true` from `package.json` first. Do not commit the copy.

```sh
cp package-lock.json npm-shrinkwrap.json
npm publish
rm npm-shrinkwrap.json
```

An image build checks the plugin first: a valid manifest, a namespace other than `builtin`, a `version` equal to the tag, an `apiVersion` that admits the image's SDK, a committed `package-lock.json` (a published `npm-shrinkwrap.json` for an npm package) and no runtime dependency that cannot be bundled (such as a native addon).

## Documentation

A plugin brings its own guide. Put Markdown files into `docs/<locale>/` and name the folder in the manifest:

```ts
docs: { dir: "docs" },
```

While the plugin is enabled, its pages are shown under `/docs/plugins/<namespace>/<name>` and found by the search of the documentation. The file named like the plugin (`docs/en/budget.md`) is the main page; every other file gets an address below it. A reader gets the page in the first of their languages that it is written in.

Each file starts with a front matter:

```yaml
---
title: Budget
order: 10
audience: user
---
```

- `title` is the name in the navigation, `order` sorts the pages of the plugin, and `audience` is `user`, `admin` or `developer`.
- Write the same headings in every language, in the same order. Every language then has the English anchors, so a link to a section works in all of them.
- Link to another page of the plugin by its file name (`rates.md#currencies`), with the anchor of the heading in that file.
- The pages are public, like all documentation. A picture shows as its alternative text, and HTML tags are left out.

**Block types in the cheat sheet.** The [cheat sheet](cheat-sheet.md) of an instance lists the blocks of all enabled plugins. Describe yours in the `syntax` contribution:

```ts
syntax: {
	lang: "budget",
	schema: budgetSchema,
	docs: {
		description: m.docs_budget,
		example: "```budget\n---\namount: 500\n---\nA projector\n```",
		shorthand: "budget amount:500 A projector",
	},
	// …
},
```

`description` is a message, `example` is the Markdown someone would write, and `shorthand` is an optional line for a block type that has an `abbreviation`. The fields are read from the schema. Mark a field that only the app writes with `v.metadata({ undocumented: true })`, and it stays out of the list.

## What readers see of your syntax

These fields of a `syntax` contribution work wherever a protocol is shown: the preview, the read-only pages and the PDF.

- **`checkboxStates`** add statuses to task lines: `{ char: ">", status: "deferred", label: m.deferred, icon: "clock" }` makes `- [>] Call Max` a task that starts with the icon and the label. The PDF prints the label alone.
- **`identity.resolve(id)`** answers what stands for a reference `[[ID]]` of your namespace, usually `referenceLink(id, href)` from the SDK. Without an answer the reference stays as written. It only knows the ID, for every reader alike, so do not put anything confidential into it. On the public page and in the PDF a link into the app is shown as its text, because the reader may have no account.
- **`transforms`** are passes over the parsed text, for example for a total that a block shows. They get a copy: the text never changes, and `ctx.protocols.readTree` does not see them. Your `index` handler does. A pass may change what the top-level nodes hold, but not add, remove, move or retype top-level nodes. In the public version the tree holds the public parts only.

What fails here is logged and left out, and the protocol is shown without it.

## Lint rules

A block type's `syntax` may declare lint rules in `lintRules`. Editors show their diagnostics next to the core ones, and the publish gate blocks on them by level. A rule has:

- `id`: `<pluginId>/<rule>` in your own namespace, with the rule name in kebab case (`acme:style/phrase`). The host rejects a rule outside the namespace, a conflicting ID or alias, and a level, scope or instances value it does not know.
- `level`: `info`, `warn`, `error` or `critical`. The level alone decides whether editors may suppress a diagnostic: `critical` never, the others always (an `error` only with a reason). The host sets the level from the declaration.
- `scope`: `block` runs once per agenda block on that block's nodes; `document` (the default) runs once on the whole tree.
- `instances`: `static` (the default) or `dynamic`. A dynamic rule may name an instance in each diagnostic (`acme:style/phrase:asap`), for example one configured phrase; the instance is lowercase, at most 64 characters, and matches `[a-z0-9][a-z0-9-]*`. A static rule may not name one.
- `aliases`: former IDs that suppressions may still name. A diagnostic never names an alias.
- `check(tree, ctx)`: returns diagnostics, each with `ruleId`, `anchor.offsets` and a `message` (a message key and its inputs). Give the offsets; the host derives the lines from them. The message inputs may only be the diagnostic's own text, registry constants and public metadata, never other text of the document.
- `quickFixes(diagnostic, tree, ctx)`: optional fixes for one diagnostic, each with a stable `id`, a `label` and an `apply(tree, ctx)`. The editor calls it when the user opens the diagnostic's menu.

A rule with no `check` is reported by its block type's `lintBody` (see the block type's `body: "text"`), which names the rule in its diagnostics.

`check`, `quickFixes` and `apply` must be **pure**: the same input gives the same output, they read nothing but their arguments, and they keep no state between calls. They run in the browser and on the server alike, so they must not import server code, do I/O or read the clock. `ctx` gives the protocol (`id`, `date`, `status`), its meeting type (`id`, `shortName`), the locale and time zone, and a snapshot of **your own settings** (global and meeting-type values). Secret settings are never in the snapshot.

**Data from the server.** What a rule needs beyond the text and the settings, such as the names in a table of yours, your server gives through the `lint.occurrences` hook:

```ts
ctx.hooks.collect("lint.occurrences", async ({ protocolId, actor }) => ({
	data: { limit: await limitOf(protocolId) },
}));
```

Your rules and quick fixes read it as `ctx.data["acme:budget"]`, and so do those of other plugins, which find yours under your ID. Type it for everybody in your `types.ts`:

```ts
declare module "@tingbok/plugin-sdk" {
	interface PluginLintData {
		"acme:budget": { limit: number };
	}
}
```

- The data goes to the browser of whoever edits the protocol. Give only what `actor` may see, and only plain JSON; other data is left out and logged.
- A plugin that is off, or whose handler failed, has no entry, so a rule always allows for `undefined`.
- With `namespace` and `occurrences` next to `data`, you also list the IDs you know, for the core rules about unknown and reopened items.
- The core rules about motions read the data of whichever plugin owns the `motion` block, as `MotionLintData`. The rules about assignees apply as soon as a plugin answers `lint.directory` with the people it knows.

When a rule is at fault, the host drops its diagnostics for that run and reports `core/lint-crashed` naming your plugin and the rule. That happens when the rule throws, returns something that is not a list, names a rule or instance it did not declare, or gives offsets outside the text. A quick fix that throws counts as offering no fix.

**Quick fixes.** The host applies a chosen fix as one structured edit with the user as its origin. It parses the current text again, finds the diagnostic by its rule and anchor text, runs your `quickFixes` for it again, and writes the result. A fix whose diagnostic has gone, or whose `apply` throws, changes nothing. `ctx` is a `QuickFixContext`: the rule context plus the protocol's directory, attendees, earlier occurrences and attachments, the vocabulary the protocol accepts (keys, date fields, statuses, flags, block names and kinds), `now()` and the draft instant. The host gives you the clock, so a fix never reads it itself. A fix's `label` is a message reference, `{ key, inputs }`, that the host renders in the reader's locale.

`apply` changes the tree it is given, or returns one of its own. The host finds what is different and writes only that; everything else keeps its exact text. In a block, change the fields in `node.frontMatter.data`; the YAML follows and keeps its comments and the order of its keys.

Users suppress your diagnostics like core ones, with the forms of the syntax reference: a comment at the end of the line (`<!-- lint-ignore acme:style/phrase:asap reason="…" -->`), a scope attribute on a heading or list item, or the `lint-ignore` key of the block's front matter. Raw-text bodies can only be reached through the block's key.

The testkit checks these rules through the host's document engine: `conformanceChecks({ …, syntax })` takes a `SyntaxHarness` (lint, parse, serialize, the samples and the context), which the host supplies. It fails a rule outside the namespace, a rule without a check or `lintBody`, a rule whose check is not pure, a diagnostic that no suppression form reaches, a critical diagnostic that a suppression takes effect on, and a quick fix that does not remove its diagnostic.

**Confidentiality check.** `conformanceChecks` also runs the plugin's public surfaces as an anonymous reader: its routes with `auth: "public"`, and its routes and actions that need only `core:protocol.read`. The host serves `ctx.protocols` with a protocol whose internal part carries a marker (the internal version goes to the system level only), and the check fails when a handler returns the marker. A plugin that reads in `ctx.asSystem` must filter for its caller. `createTestHost({ protocols })` gives your own tests the same reader, and `host.surfaces(id)` lists a plugin's registered actions and routes. `protocolAccess: { internal: ["u1"], edit: ["u2"] }` names the accounts that read internal parts and the ones that edit, create, publish and so on. The reader keeps what your plugin writes: it finds headings and fenced blocks line by line, so it knows less than the app's parser, and `publish` only moves the status, without checks or PDFs. `host.as(actor, fn)` runs a call for somebody, such as an export; without it a call runs as the system.

## Sample plugins

The host's `tests/fixtures/plugins/` holds sample plugins used by its tests. They are not part of the SDK; read them as examples of manifest, server, client and message files:

- `example-hello`: an action with a permission, a route, a setting, a page and a confirmation dialog;
- `example-lib-v1` and `example-lib-v2`: one plugin in two versions, with different exports;
- `example-consumer`: reads another plugin through its exports, with an optional dependency;
- `example-lang-fr` and `example-ja-only`: translations of another plugin's messages, and a plugin with a single language;
- `example-surface`: every extension point once, in the smallest way that shows it works;
- `roadmap-import`, `roadmap-chat`, `roadmap-poll` and `roadmap-suggest`: small versions of whole plugins, written with nothing but the SDK's package: an import of files, a signed webhook, a vote built on another plugin, and suggestions in the editor.
