# Example plugin

A Tingbok plugin with one server action, `greet`, and its messages in English and German.

## Set up

1. Install the dependencies: `npm install`. The dependency on `@tingbok/plugin-sdk` is the release tarball of the Tingbok version this plugin targets.
2. Generate the message module: `npm run i18n`. Run it after every change to `messages/`.
3. Type check: `npm run typecheck`.

## Run it in a Tingbok checkout

Clone this plugin next to the Tingbok host and add it to the host's git-ignored `plugins.local.ts`:

```ts
export default [{ path: "../example-plugin" }];
```

Then run `npm run dev` in the host.

## Check it

`tingbok-plugin check` in this folder verifies that no host file is in it and that the dependency is a release tarball, not a `file:` path.
