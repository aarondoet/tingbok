# Example plugin

A Tingbok plugin with one server action, `greet`, one page, and its messages in English and German.

## Set up

1. Install the dependencies: `npm install`. The dependency on `@tingbok/plugin-sdk` is the release tarball of the Tingbok version this plugin targets.
2. Generate the message module: `npm run i18n`. Run it after every change to `messages/`.
3. Type check: `npm run typecheck`.
4. Test: `npm test`. Without `DB_NAME`, the tests start a PostgreSQL container (Docker). With the `DB_*` variables set, they use that database, whose user may create roles and schemas.

Commit `package-lock.json`: an instance installs the plugin from it.

## Run it in a Tingbok checkout

Clone this plugin next to the Tingbok host and add it to the host's git-ignored `plugins.local.ts`:

```ts
export default [{ path: "../example-plugin" }];
```

Then run `npm run dev` in the host. A new plugin starts disabled: enable it at <http://localhost:5173/admin/plugins> (sign in as the mock provider's user `admin`), then open <http://localhost:5173/x/example/plugin/hello>.

## Check it

`npx tingbok-plugin check` in this folder verifies that no host file is in it and that no dependency is a `file:` path. `--host <path>` also runs the checks of that Tingbok checkout.
