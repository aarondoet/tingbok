import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	conformanceChecks,
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestPlugin,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { fetchBinaries, readPluginPackage } from "@tingbok/plugin-sdk/tooling";
import { afterEach, describe, expect, it } from "vitest";
import {
	ALL_INTERNAL_MARKERS,
	INTERNAL_MARKERS,
	PUBLIC_MARKER,
	SOURCE_FIXTURE,
} from "../../tests/confidentiality/fixtures.ts";
import { exportPage } from "../../tests/helpers/export-page.ts";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { readOffice } from "../../tests/helpers/office.ts";
import { useTestDatabase } from "../../tests/helpers/postgres.ts";
import { publicTextOf } from "../../tests/helpers/public-text.ts";
import { createConverter } from "./convert.ts";
import { type Format, FORMATS, MEDIA_TYPES } from "./formats.ts";
import manifest from "./manifest.ts";
import server from "./server.ts";

/*
 * The downloads with the real pandoc, which is fetched as the build fetches it. The page of the testkit is plain; the
 * one of the app, with its template, is converted at the end.
 */

type ActorRef = Parameters<TestHost["as"]>[0];

const ID = "tingbok:office-export" as PluginId;
const { pandoc } = (await fetchBinaries(
	readPluginPackage(import.meta.dirname),
	{
		cacheDir: join(process.cwd(), "node_modules/.cache/plugin-binaries"),
	},
)) as { pandoc: string };
const binaries = { [ID]: { pandoc } };

const { env } = await useTestDatabase();
const plugin: TestPlugin = { manifest, server: server as never };

useLocale("en");

for (const check of conformanceChecks({
	plugins: [plugin],
	id: ID,
	database: () => databaseFromEnv(env),
	binaries,
})) {
	it(check.name, check.run);
}

let host: TestHost | undefined;
afterEach(async () => {
	await host?.close();
	host = undefined;
});

const PROTOCOL: TestProtocol = {
	id: "0198c000-0000-7000-8000-000000000001",
	slug: "bm-2026-03-02",
	typeId: "0198c000-0000-7000-8000-00000000000a",
	date: "2026-03-02",
	publishedAt: "2026-03-05T08:00:00Z",
	publicText: publicTextOf(SOURCE_FIXTURE),
	internalText: SOURCE_FIXTURE,
};
const VISITOR: ActorRef = { kind: "anonymous" };

const start = async (program = pandoc) => {
	host = await createTestHost({
		plugins: [plugin],
		database: databaseFromEnv(env),
		binaries: { [ID]: { pandoc: program } },
		types: [
			{
				id: PROTOCOL.typeId!,
				name: "Board",
				shortName: "BM",
				anonymousRead: true,
			},
		],
		protocols: [PROTOCOL],
	});
	return host;
};

type Asked = {
	format?: Format;
	version?: "public" | "internal";
	ref?: string;
	slug?: string;
	actor?: ActorRef;
	address?: string;
	locale?: string;
};

/** Calls a route of the plugin as the host does. */
function get({
	format = "docx",
	version,
	ref,
	slug = PROTOCOL.slug!,
	actor = VISITOR,
	address = "192.0.2.1",
	locale = "en",
}: Asked = {}): Promise<Response> {
	const path = `/protocols/:slug${ref === undefined ? "" : "/blocks/:ref"}/export.${format}`;
	const { route } = host!
		.surfaces(ID)
		.routes.find((candidate) => candidate.path === path)!;
	expect(route.auth).toBe("public");
	return host!.as(actor, () =>
		route.handler(
			{ version } as never,
			{
				db: host!.db(ID),
				actor,
				params: { slug, ...(ref === undefined ? {} : { ref }) },
				headers: new Headers(),
				clientAddress: address,
				locale,
			} as never,
		),
	) as Promise<Response>;
}

const textOf = async (response: Response, format: Format) =>
	(await readOffice(new Uint8Array(await response.arrayBuffer()), format)).text;

describe("a download", () => {
	it.each(FORMATS)("is the public version as %s", async (format) => {
		await start();
		const response = await get({ format });
		expect(response.status).toBe(200);
		expect(Object.fromEntries(response.headers)).toMatchObject({
			"content-type": MEDIA_TYPES[format],
			"content-disposition": `attachment; filename="bm-2026-03-02.${format}"; filename*=UTF-8''bm-2026-03-02.${format}`,
			"x-content-type-options": "nosniff",
			"cache-control": "private, no-cache",
		});
		const length = response.headers.get("content-length");
		expect((await response.clone().arrayBuffer()).byteLength).toBe(
			Number(length),
		);
		const text = await textOf(response, format);
		expect(text).toContain(PUBLIC_MARKER);
		for (const marker of ALL_INTERNAL_MARKERS)
			expect(text).not.toContain(marker);
	});

	it.each(FORMATS)(
		"is the internal version as %s for who may read it",
		async (format) => {
			await start();
			const response = await get({
				format,
				version: "internal",
				actor: { kind: "system" },
			});
			expect(await textOf(response, format)).toContain(INTERNAL_MARKERS.fence);
		},
	);

	it("refuses the internal version to a visitor", async () => {
		await start();
		await expect(get({ version: "internal" })).rejects.toThrow(
			expect.objectContaining({ name: "AccessDenied" }),
		);
	});

	it("is one block, in its public version, with a name every system can store", async () => {
		await start();
		const response = await get({ ref: "M-1 ü'", actor: { kind: "system" } });
		expect(response.headers.get("content-disposition")).toBe(
			`attachment; filename="bm-2026-03-02-M-1 _'.docx"; filename*=UTF-8''bm-2026-03-02-M-1%20%C3%BC%27.docx`,
		);
		expect(await textOf(response, "docx")).toContain("M-1");
	});

	it("tells a visitor in their language that there is no such protocol", async () => {
		await start();
		const response = await get({ slug: "nothing", locale: "de" });
		expect(response.status).toBe(404);
		expect(response.headers.get("content-type")).toBe(
			"text/plain; charset=utf-8",
		);
		expect(await response.text()).toMatch(/^Dieses Dokument gibt es nicht/);
	});

	it("is limited for each user and each address", async () => {
		// The limit is about the requests, so nothing has to be converted.
		await start("/nowhere/pandoc");
		const ask = (asked: Asked) => get({ slug: "nothing", ...asked });
		for (let i = 0; i < 30; i++) expect((await ask({})).status).toBe(404);
		const refused = await ask({});
		expect(refused.status).toBe(429);
		expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
		expect(await refused.text()).toMatch(/^Too many downloads/);
		expect((await ask({ address: "192.0.2.2" })).status).toBe(404);
		expect((await ask({ actor: { kind: "user", id: "u1" } })).status).toBe(404);
	});
});

describe("a conversion that fails", () => {
	const scriptThat = (script: string): string => {
		const path = join(mkdtempSync(join(tmpdir(), "pandoc-")), "pandoc");
		writeFileSync(path, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
		return path;
	};

	it("tells the reader when the protocol is too large", async () => {
		await start(scriptThat("exit 251"));
		const response = await get();
		expect(response.status).toBe(504);
		expect(await response.text()).toMatch(/could not be made in time/);
	});

	it("is an error of the app otherwise", async () => {
		await start(scriptThat("exit 1"));
		await expect(get()).rejects.toThrow("pandoc failed with exit code 1");
	});
});

describe("the document made of the app's own page", () => {
	const convert = createConverter({ program: pandoc });
	const PIXEL = Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
		"base64",
	);
	const TEXT = `Everybody is here.

## Budget & plans

| Item | Cost |
| --- | --- |
| Chairs | 40 € |

- [x] Book the room
- [ ] Order chairs

1. First
2. Second <3

![The plan](plan.png) ![The sketch](missing.png)

## Staff

\`\`\`internal
---
title: Personnel matter
---
Nobody else knows.
\`\`\`
`;

	it.each(FORMATS)("holds everything that is on it as %s", async (format) => {
		const page = await exportPage(TEXT, { images: { "plan.png": PIXEL } });
		const document = await readOffice(await convert(page, format), format);
		const lines = document.text.split("\n").map((line) => line.trim());
		expect(document.title).toBe("Board 2026-03-02");
		// Once, as the title of the document: not as a heading as well.
		expect(lines.filter((line) => line === "Board 2026-03-02")).toHaveLength(1);
		expect(lines).toEqual(
			expect.arrayContaining([
				"Everybody is here.",
				"Budget & plans",
				"Chairs",
				"40 €",
				"Done Book the room",
				"Open Order chairs",
				"Second <3",
				"Personnel matter",
			]),
		);
		expect(document.text).toContain("The sketch");
		expect(document.images).toHaveLength(1);
		expect(document.text).not.toContain("Nobody else knows.");
		// Headings are headings, so the document has an outline.
		expect(document.xml).toMatch(
			format === "docx"
				? /<w:pStyle w:val="Heading2" ?\/>/
				: /<text:h [^>]*text:outline-level="2"/,
		);
		expect(document.xml).toMatch(
			format === "docx" ? /<w:tbl>/ : /<table:table /,
		);
	});

	it.each(FORMATS)(
		"says as %s that a draft is a draft, and marks what is internal",
		async (format) => {
			const page = await exportPage(TEXT, {
				status: "draft",
				version: "internal",
			});
			const { text, xml } = await readOffice(
				await convert(page, format),
				format,
			);
			expect(text.trim()).toMatch(/^Board 2026-03-02\s+DRAFT\s*\n/);
			expect(text).toContain("Internal version, not for distribution");
			const quote =
				format === "docx"
					? /<w:pStyle w:val="BlockText" ?\/>(?:(?!<\/w:p>).)*Nobody/s
					: /<text:p text:style-name="Quotations">(?:(?!<\/text:p>).)*Nobody/s;
			expect(xml).toMatch(quote);
		},
	);
});
