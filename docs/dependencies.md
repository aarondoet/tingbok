# Runtime dependencies

The production bundle includes everything it imports, so nearly every package is a `devDependency`. A package goes into `dependencies`, and is installed in the image with `npm ci --omit=dev`, only if it cannot be bundled. Typical reasons: a native addon, a package that locates its own binaries or data files at runtime, or unbundleable dynamic loading. Every entry in `dependencies` has a line here saying why.

CI proves the rule. It builds the app, installs it with `npm ci --omit=dev` into a clean directory (as the Docker runtime stage does), boots it and runs the smoke tests.

## `dependencies`

| Package | Why it cannot be bundled |
| --- | --- |
| `playwright-core` | Locates and drives a browser binary at runtime and ships protocol data files. Used for PDF rendering with the image's Chromium. |
| `sharp` | A native addon (libvips with prebuilt binaries per platform). Generates the 32, 180 and 192 px PNG icons from the admin-selected favicon and reads the size of the share image (P7-7). Chosen by the project owner on 2026-12-12. |
| `@opentelemetry/api` | SvelteKit 3 always keeps it external, so that instrumentation and the SvelteKit runtime share one instance of its global tracer. `pg-boss` imports it statically. Without it installed, the server fails at startup with `ERR_MODULE_NOT_FOUND`. |

(All are in `package.json`. `@opentelemetry/api` was added with the job queue, P2-8; `pg-boss` is bundled, so it is a `devDependency`, pinned by ADR 0001 and ADR 0025.)

## Peer dependencies of the plugin SDK

The SDK (`packages/plugin-sdk`) declares its peers for the application and for plugin authors; a host installs them, the SDK does not bundle them.

| Peer | Why |
| --- | --- |
| `postgres` | The testkit's connections (`@tingbok/plugin-sdk/testing`), which open the scratch databases and the plugin roles. Only the testkit imports it at run time. |
| `@tiptap/pm`, `@codemirror/autocomplete`, `commands`, `language`, `lint`, `state` and `view` (optional) | The `./editor` entry hands the host's copies of the editor libraries to the editor extensions of plugins (ADR 0080). The other entries only use their types. |
| `vite` (optional) | Types of the testing preset (`@tingbok/plugin-sdk/testing/vite`). The preset itself imports nothing at run time from Vite. |
| `typescript` (optional) | The `./tooling` entry generates the plugin API snapshots with the TypeScript compiler API (ADR 0042). The other entries do not import it. |

## Build-only tools

| Package | Why |
| --- | --- |
| `yazl` (development, with `@types/yazl`) | Writes the protocol ZIP and the instance export (ADR 0073) and, in `builtin:people`, the export of a person's data (ADR 0075): streaming, with ZIP64 for archives above 4 GB. Bundled into the server code. Not in the image. Chosen by the project owner on 2026-12-23. |
| `yauzl` (development, with `@types/yauzl`) | Reads those archives in tests only. |
| `@xmldom/xmldom` (development) | Reads the Atom and RSS documents of `tingbok:feeds` in tests only, so that their validity is checked by a parser that did not write them (`tests/helpers/feed-validity.ts`). Chosen by the project owner on 2026-12-25. |
| `@aws-sdk/lib-storage` (development) | The multipart upload behind `Storage.putFile` on S3 (ADR 0073), for files above the limit of one PUT. Same release line as `@aws-sdk/client-s3`, its peer. Bundled into the server code. |
| `@sveltejs/package` (development) | Builds the SDK's `dist/` with JavaScript, declarations and `.svelte` sources (ADR 0043). Not in the image. |
| `liquidjs` (development) | The Liquid engine for the PDF templates (P7-1). Bundled into the server code; templates cannot read files (`include` has no file system) and rendering is limited in time and memory. Not in the image. |
| `size-limit`, `@size-limit/file` (development) | The bundle budget in CI (`npm run size`, ADR 0102): adds up the compressed files of each page, which `scripts/bundle-budget.ts` reads from the build, and compares them with the limit. Not in the image. |
| `nodemailer` (development, with `@types/nodemailer`, in `src/plugins/builtin/mail/package.json`) | The SMTP transport of `builtin:mail` (P8-9). Verified in ADR 0001 and bundled into the server code, so it is not in the image's runtime dependencies. The plugin folder is a workspace, so `npm ci` installs it there. Chosen by the project owner on 2026-12-14. |
| `jose` (development, in `plugins/online-meetings/package.json`) | Signs the Jitsi tokens of `tingbok:online-meetings`. The app uses the same package and version line. Bundled into the server code of a build that has the plugin. Not in the image. |
| `@zip.js/zip.js`, `yaml` (development, in `plugins/import/package.json`) | Unpack a ZIP and read the front matter of its texts in the browser, for `tingbok:import` (ADR 0093): zip.js reads archives above 4 GB piece by piece from the chosen file, without loading them. Bundled into the browser code of a build that has the plugin. Not in the image. |
| `@cloudflare/blindrsa-ts` (development, in `plugins/ballots/package.json`) | Blinds the ballot papers of a secret vote in the browser and takes the blinding off again (RFC 9474), for `tingbok:ballots` (ADR 0079). Bundled into the browser code of a build that has the plugin; the server signs with Node's own RSA. Not in the image. |
| `mediabunny` (development, in `plugins/ai-assist/package.json`) | Reads a sound or video file in the browser and cuts it into short compressed parts, for `tingbok:ai-assist` (ADR 0101): it reads from the chosen file piece by piece, so a long recording is never in memory as a whole. Bundled into the browser code of a build that has the plugin. MPL-2.0. Chosen by the project owner (2026-12-29). Not in the image. |
| `@libpdf/core` (development, in `plugins/signatures/package.json`) | Appends the page about the signatures to a published PDF without changing its bytes, and writes signatures with certificates into it, for `tingbok:signatures` (ADR 0098, ADR 0099). Pinned: it is below version 1.0. MIT. Chosen by the project owner (2026-12-28). |
| `@expo-google-fonts/noto-sans` (development, in `plugins/signatures/package.json`) | The font of that page as TTF files, which LibPDF embeds: the app's bundled PDF font is WOFF2 only. Font under the OFL. |
| `pkijs`, `asn1js` (development, in `plugins/signatures/package.json`) | Write the certificate of one signature and read timestamps and revocation lists, for `tingbok:signatures` (ADR 0099): Node can read certificates but not make them. LibPDF uses the same two. BSD-3-Clause. |
| `papaparse` (development, with `@types/papaparse`, in `src/plugins/builtin/people/package.json`) | Reads and writes the CSV files of `builtin:people` (B6). Bundled into the server code. Not in the image. The plugin gives it its own pattern for cells that spreadsheets run as formulas, because the built-in one misses cells with line breaks. Chosen by the project owner on 2026-12-23. |
| `remark-rehype`, `rehype-sanitize`, `rehype-stringify` (development) | Turn the Markdown tree into sanitised HTML for the editor preview (P5-9) and the PDF and print HTML (P7-1). They are bundled into the client and server code. Not in the image. |

## Programs of plugins

A plugin's package.json pins the programs it needs (`tingbokPlugin.binaries`, ADR 0092). The build fetches them, and only an image with the plugin holds them.

| Program | Why |
| --- | --- |
| pandoc 3.15 (`plugins/office-export/package.json`) | Writes the Word and OpenDocument files of `tingbok:office-export`. A native, statically linked program under the GPL, started as a process of its own, never linked with the app. Chosen by the project owner (2026-12-28). |

## In-repo replacements and extensions

Small pieces written in this repository instead of using, patching or fighting a library:

| Piece | Instead of | Why |
| --- | --- | --- |
| IPP encoder/decoder (RFC 8010) | `ipp`, `@sealsystems/ipp`, `ipp-easyprint`, `ipp-encoder` | `ipp` cannot be bundled (it uses `arguments.callee`). `@sealsystems/ipp` depends on `moment`, which is banned here and has a known vulnerability. `ipp-easyprint` wraps it, and `ipp-encoder` is unmaintained since 2016. The needed subset (printer attributes, validate, print, job attributes) is about 70 lines and is tested against CUPS' `ippeveprinter`. |
| UUIDv7 generator (`src/lib/server/db/uuid.ts`) | `uuid` | About 20 lines on `crypto.getRandomValues` with an injectable clock and randomness (reproducible seeds and tests). Primary keys use PostgreSQL's native `uuidv7()`. |
| User-agent summary (`src/lib/server/auth/user-agent.ts`) | `ua-parser-js`, `bowser` | The session list only needs "browser on system" for the common browsers and systems, a few regular expressions; anything else is shown as the raw text. `ua-parser-js` is AGPL from version 2. |
| Seed randomness (mulberry32, `src/lib/server/db/seed/random.ts`) | `seedrandom`, `@faker-js/faker`'s generator | A few lines; seeds need only reproducible numbers in [0, 1), one stream per seed name. |
| ESLint rules `require-raw-sql-reason` and `no-svelte-raw-text` | — | No existing rule requires a reason comment on raw SQL, and `eslint-plugin-svelte` has no rule against hard-coded text in markup. |

## Bugs in dependencies and their workarounds

| Dependency | Bug | Workaround | Remove when |
| --- | --- | --- | --- |
| `mdast-util-from-markdown` 2.1.0 (under `remark-parse` 11.0.0 and `micromark` 4.0.3) | A list item whose last child is a fenced code block with no line ending after it, followed by a sibling item, gets an end offset that runs past the sibling's start. The library's "fix position" step falls back to the end of the sibling's `listItemPrefix` instead of its start, so the item ends one character too late. The tree shape is right; only the offsets are wrong (e.g. `"- ```\n-"`: the first item ends at 7, the second starts at 6). | `fitSiblingOffsets` in `src/lib/syntax/positions.ts` moves a list item that runs past the start of the next item back to that start, with the descendants that run past it too, and recomputes its line and column. Other nodes are not touched, so the offsets the library gives them stay as they are. It runs once, right after the parser. Trees whose list items do not overlap are unchanged. Tests: `src/lib/syntax/positions.test.ts`, and the offsets property test in `parse.test.ts`. | A release of `mdast-util-from-markdown` fixes the offset and the upgrade is verified by the offsets property test. Then remove the fit and its tests. Upstream report: not yet filed; file it at `syntax-tree/mdast-util-from-markdown` and link it here. |
| `mdast-util-gfm-autolink-literal` 2.1.2 (under `remark-gfm`) | A mail or web address with an escape in it, such as `a\@example.org`, becomes a link in a step after the parser, and the nodes of that step have no positions. Code that moves the offsets of a block's body to their place in the document then failed. | `fillPositions` in `src/lib/syntax/positions.ts` gives such nodes the place of the text they replace: the first one its whole range, the others an empty one at its end. Tests: `src/lib/syntax/positions.test.ts` and `parse-blocks.test.ts`. | The library gives these nodes positions. |

Both are position-only corrections. They do not change how the document is parsed, so the lossless round-trip and the document format are unaffected.
