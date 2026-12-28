# ADR 0092: Programs that come with a plugin

- Status: accepted
- Date: 2026-12-28

## Context

A plugin is bundled into the server's code, so it can use any JavaScript package. Some work needs a program that cannot be bundled: `tingbok:office-export` turns protocols into Word and OpenDocument files with pandoc, a native program of 176 MB. The base image must not grow for the operators who do not use the plugin, and neither the app nor the image builder may know an official plugin (ADR 0076). Until now a plugin had no way to bring a program with it.

## Decision

**The plugin names its programs in its package.json** (owner, 2026-12-28). `tingbokPlugin.binaries` has, for each program and each platform, the address of a release archive (`.tar.gz`, `https:`), its SHA-256 digest and the file in it. The plugin's version therefore fixes the version of the program, and an update of the plugin updates both.

**The build fetches them, and nothing else does.** `npm run build` (which `tingbok-build` runs) and the development server download each program once into a cache, check the digest of the archive, and unpack that one file. A program that is missing for the platform, cannot be fetched or has another digest stops the build. The build output holds the programs of its plugins, and the image only copies it. The running app never downloads anything.

**A plugin asks for the path** with `ctx.binaries.path(name)`, and starts the program itself. Asked in `setup`, a missing program keeps the plugin from starting, and its page in the administration says why. The limits on time, memory, environment and parallel runs are the plugin's task, because only it knows the program; the developer guide lists them.

**In tests** `fetchBinaries` of the SDK's tooling fetches the same programs, and the test host and the conformance checks take their paths.

Alternatives that were rejected:

- *Pandoc's WebAssembly build as an npm package*: needs no download step and is the same file for every processor, but is slower, needs twice the memory, and runs inside the app's process.
- *Pandoc in the base image*: 176 MB for everybody.
- *A line in the operator's Dockerfile*: every operator would have to keep the program's version in step with the plugin's.

## Consequences

- `tingbok-build` needs access to the addresses the plugins name. Behind a proxy it follows `HTTPS_PROXY`.
- A plugin author who raises the version of a program changes the address and the digest for every platform.
- Programs are trusted like the rest of a plugin: the digest proves that the file is the one its author tested, not that it is harmless.
- Whoever distributes an image with such a plugin also distributes the program, under its own licence.
