/*
 * The confidentiality matrix: every route of the inventory (`tests/confidentiality/inventory.ts`) that returns
 * protocol data is called at each reader level, and no internal marker may appear in any answer that a reader
 * without internal access receives. The levels are anonymous, public (a member), internal (a board member) and
 * editorial (an editor). The admin level runs the admin-only routes and the remote functions, which only an
 * administrator can reach; its answers are checked for markers too.
 *
 * The protocol is seeded through the test route `POST /test/confidential` (the real collaboration store, the
 * real attachment upload and the real publish flow), so every marker is in the database the app reads from.
 */
import { randomUUID } from "node:crypto";
import { readPdf } from "../helpers/pdf.ts";
import { readZip } from "../helpers/zip.ts";
import { loginAs } from "../helpers/login.ts";
import {
	METADATA_ENTRIES,
	PLUGIN_ENTRIES,
	REMOTE_ENTRIES,
	TEXT_ENTRIES,
} from "../confidentiality/matrix-entries.ts";
import { readFileSync } from "node:fs";
import {
	ALL_INTERNAL_MARKERS,
	INTERNAL_MARKERS,
	PUBLIC_MARKER,
	SOURCE_FIXTURE,
} from "../confidentiality/fixtures.ts";
import { expect, test } from "./test.ts";

/**
 * The title of the internal fence. It is not a leak marker: a placeholder's title is public by design
 * (`{internal title="…"}`), so no marker check looks for it.
 */
const INTERNAL_TITLE = "MARKER-internal-title-3e9a";

/** Every string that must stay out of the answers to a reader without internal access. */
const LEAKS: readonly string[] = [...ALL_INTERNAL_MARKERS];

/** The groups of the seeded meeting type: `editor` edits and reads, `board` reads the internal parts. */
const GROUPS = { editorial: "editor", internal: "board" } as const;

/**
 * The document of the matrix: the shared fixture, a motion block for the block export, an internal title. The
 * motion has no ID in the text: the compile gives each block its ID, and a typed ID must refer to an issued one.
 */
const SOURCE = `---
date: 2026-12-21
---

## Motions

\`\`\`motion
---
title: Budget approved
---
${PUBLIC_MARKER} the motion text.
\`\`\`

${SOURCE_FIXTURE}
## Budget {internal title="${INTERNAL_TITLE}"}

Budget text, which is internal in its whole item.
`;

/** The attachments: one public, one internal, each with a marker in its body. */
const ATTACHMENTS = [
	{ name: "public-agenda.png", access: "public" as const, text: PUBLIC_MARKER },
	{
		name: "internal-minutes.png",
		access: "internal" as const,
		text: INTERNAL_MARKERS.fence,
	},
];

type Level = {
	level: "anonymous" | "public" | "internal" | "editorial" | "admin";
	user?: { name: string; groups: string[] };
};

const LEVELS: Level[] = [
	{ level: "anonymous" },
	{ level: "public", user: { name: "Matrix Public", groups: ["member"] } },
	{
		level: "internal",
		user: { name: "Matrix Internal", groups: ["member", GROUPS.internal] },
	},
	{
		level: "editorial",
		user: { name: "Matrix Editorial", groups: ["member", GROUPS.editorial] },
	},
	{ level: "admin", user: { name: "Matrix Admin", groups: ["admin"] } },
];

/** The inventory entries each level's run exercises. The exemptions are named in the inventory. */
/** Runs in the browser's own cookie jar: the page's requests and `page.request` share it. */
type Seeded = {
	typeId: string;
	protocolId: string;
	slug: string;
	publicPath: string;
	/** The ID the compile gave the motion block of the seeded protocol. */
	motion: string;
};

async function seed(page: import("@playwright/test").Page): Promise<Seeded> {
	const response = await page.request.post("/test/confidential", {
		data: {
			source: SOURCE,
			editorial: GROUPS.editorial,
			internal: GROUPS.internal,
			attachments: ATTACHMENTS,
		},
	});
	expect(response.status(), await response.text()).toBe(200);
	return (await response.json()) as Seeded;
}

/** The bearer key of the signed-in user: a key for the user's own permissions (`core:protocol.read`). */
async function keyFor(
	page: import("@playwright/test").Page,
	email: string,
): Promise<string> {
	const found = await page.request.get(
		`/test/confidential?email=${encodeURIComponent(email)}`,
	);
	const { id } = (await found.json()) as { id: string | null };
	expect(id, "the user exists after signing in").not.toBeNull();
	const created = await page.request.get(
		`/test/api-keys?op=create&userId=${id}`,
	);
	const { secret } = (await created.json()) as { secret: string };
	return secret;
}

/** Collects the markers of `text` that must not appear for this level. */
function leaksIn(where: string, text: string): string[] {
	return LEAKS.filter((marker) => text.includes(marker)).map(
		(marker) => `${where} shows ${marker}`,
	);
}

/** Reads a response: a PDF through its text (the bytes are compressed), anything else as text. */
async function answerText(
	response: import("@playwright/test").APIResponse,
	kind: "pdf" | "zip" | "text",
): Promise<string> {
	if (kind === "zip" && response.ok()) {
		// The names count too: an internal attachment's name is internal.
		return [...(await readZip(await response.body()))]
			.map(([name, bytes]) => `${name}\n${bytes.toString("utf8")}`)
			.join("\n");
	}
	if (kind === "pdf") {
		try {
			return (await readPdf(new Uint8Array(await response.body()))).text;
		} catch {
			// An error page is not a PDF: its text is checked instead.
		}
	}
	return response.text();
}

/** The names of the functions a remote file exports (`export const name = remoteForm(…)`). */
function remoteFunctionsOf(file: string): string[] {
	const source = readFileSync(
		new URL(`../../${file}`, import.meta.url),
		"utf8",
	);
	return [...source.matchAll(/^export const (\w+) =/gm)].map((m) => m[1] ?? "");
}

test.describe("the confidentiality matrix", () => {
	for (const reader of LEVELS) {
		test(`a ${reader.level} reader gets no internal marker from any route that returns protocol data`, async ({
			page,
		}) => {
			// Every route in turn: that alone takes about 20 seconds.
			test.setTimeout(90_000);
			const seeded = await seed(page);
			// The seed route answers only ids and the public path, so every level records that it was called.
			const covered = new Set<string>([
				"src/routes/(test)/test/confidential/+server.ts",
			]);
			const leaks: string[] = [];
			// Only readers without internal access must never see a marker. Internal and editorial readers
			// are checked for the internal text instead (below); admins are checked on their admin-only answers.
			const mayNotSee =
				reader.level === "anonymous" || reader.level === "public";
			const checksAnswers = mayNotSee || reader.level === "admin";

			let email: string | undefined;
			if (reader.user) {
				email = `${reader.level}-${randomUUID()}@example.org`;
				await loginAs(page, { ...reader.user, email });
			}
			const bearer =
				email === undefined ? undefined : await keyFor(page, email);
			const headers: Record<string, string> =
				bearer === undefined ? {} : { authorization: `Bearer ${bearer}` };

			/** One HTTP answer: its markers are checked, and the entries it covers are recorded. */
			async function check(
				entries: readonly string[],
				label: string,
				url: string,
				kind: "pdf" | "zip" | "text" = "text",
				requestHeaders: Record<string, string> = headers,
			): Promise<string> {
				const response = await page.request.get(url, {
					headers: requestHeaders,
					failOnStatusCode: false,
				});
				const text = await answerText(response, kind);
				if (mayNotSee) {
					leaks.push(...leaksIn(`${label} (${url})`, text));
				}
				for (const entry of entries) covered.add(entry);
				return text;
			}

			if (reader.level === "admin") {
				// Admins reach the admin-only routes; their answers must still hold no marker.
				await check(
					["src/routes/(app)/admin/audit/export/+server.ts"],
					"the audit export",
					"/admin/audit/export",
				);
				for (const path of ["/admin/webhooks", "/admin/seo"]) {
					await page.goto(path);
					leaks.push(...leaksIn(path, await page.content()));
				}
			} else {
				// Text: the public page, the app pages, the exports and the REST API.
				await check(
					[
						"src/routes/p/[type]/[slug]/+page.ts",
						"src/routes/p/[type]/[slug]/+page.server.ts",
					],
					"the public page",
					seeded.publicPath,
				);
				await check(
					["src/routes/p/[type]/[slug]/export.pdf/+server.ts"],
					"the public PDF",
					`${seeded.publicPath}/export.pdf`,
					"pdf",
				);
				await check(
					[
						"src/routes/(app)/protocols/[slug]/+page.ts",
						"src/routes/(app)/protocols/[slug]/+page.server.ts",
					],
					"the protocol page",
					`/protocols/${seeded.slug}`,
				);
				await check(
					[
						"src/routes/(app)/protocols/[slug]/history/+page.ts",
						"src/routes/(app)/protocols/[slug]/history/+page.server.ts",
					],
					"the history page",
					`/protocols/${seeded.slug}/history`,
				);
				await check(
					[
						"src/routes/(app)/protocols/[slug]/delete/+page.ts",
						"src/routes/(app)/protocols/[slug]/delete/+page.server.ts",
					],
					"the confirmation page of a deletion",
					`/protocols/${seeded.slug}/delete`,
				);
				await check(
					["src/routes/(app)/protocols/[slug]/export.pdf/+server.ts"],
					"the protocol PDF",
					`/protocols/${seeded.slug}/export.pdf`,
					"pdf",
				);
				await check(
					["src/routes/(app)/protocols/[slug]/export.pdf/+server.ts"],
					"the internal protocol PDF",
					`/protocols/${seeded.slug}/export.pdf?version=internal`,
					"pdf",
				);
				for (const query of ["", "?version=internal"]) {
					await check(
						["src/routes/(app)/protocols/[slug]/export.zip/+server.ts"],
						"the protocol ZIP",
						`/protocols/${seeded.slug}/export.zip${query}`,
						"zip",
					);
					await check(
						["src/routes/api/v1/[...path]/+server.ts"],
						"the REST API ZIP",
						`/api/v1/protocols/${seeded.protocolId}/export.zip${query}`,
						"zip",
					);
				}
				await check(
					[
						"src/routes/(app)/protocols/[slug]/blocks/[ref]/export.pdf/+server.ts",
					],
					"the block PDF",
					`/protocols/${seeded.slug}/blocks/${seeded.motion}/export.pdf`,
					"pdf",
				);
				await check(
					["src/routes/api/v1/[...path]/+server.ts"],
					"the REST API text",
					`/api/v1/protocols/${seeded.protocolId}/markdown`,
				);
				await check(
					["src/routes/api/v1/[...path]/+server.ts"],
					"the REST API internal text",
					`/api/v1/protocols/${seeded.protocolId}/markdown?version=internal`,
				);
				await check(
					["src/routes/api/v1/[...path]/+server.ts"],
					"the REST API text without a key",
					`/api/v1/protocols/${seeded.protocolId}/markdown`,
					"text",
					{},
				);

				// Metadata: the lists, the sitemaps, the attachments and the test route that creates a protocol.
				await check(
					["src/routes/sitemap.xml/+server.ts"],
					"the sitemap index",
					"/sitemap.xml",
				);
				await check(
					["src/routes/sitemaps/protocols-[n].xml/+server.ts"],
					"the protocol sitemap",
					"/sitemaps/protocols-1.xml",
				);
				await check(
					["src/routes/(app)/admin/audit/export/+server.ts"],
					"the audit export",
					"/admin/audit/export",
				);
				await check(
					["src/routes/(app)/meeting-types/[id]/+page.server.ts"],
					"the meeting type page",
					`/meeting-types/${seeded.typeId}`,
				);
				await check(
					[
						"src/routes/(app)/protocols/+page.ts",
						"src/routes/(app)/protocols/+page.server.ts",
					],
					"the protocol list",
					"/protocols",
				);
				await check(["src/routes/(app)/+page.server.ts"], "the dashboard", "/");
				await check(
					["src/routes/(app)/protocols/[slug]/attachments/+server.ts"],
					"the attachment list",
					`/protocols/${seeded.slug}/attachments`,
				);
				for (const file of ATTACHMENTS) {
					await check(
						["src/routes/(app)/protocols/[slug]/attachments/[name]/+server.ts"],
						`the attachment ${file.name}`,
						`/protocols/${seeded.slug}/attachments/${file.name}`,
					);
				}
				await check(
					["src/routes/(test)/test/editor-protocol/+server.ts"],
					"the test protocol route",
					"/test/editor-protocol?group=editor",
				);

				// Plugins: the sample plugin's page and API, and the built-in pages of the todos and motions plugins.
				await check(
					["src/routes/api/v1/plugins/[...path]/+server.ts"],
					"the plugin API",
					"/api/v1/plugins/fixture/sample/greeting",
				);
				await check(
					[
						"src/routes/p/x/[ns]/[name]/[...path]/+page.ts",
						"src/routes/p/x/[ns]/[name]/[...path]/+page.server.ts",
					],
					"the plugin public page",
					"/p/x/fixture/sample/hello",
				);
				for (const path of [
					"/x/fixture/sample/private",
					"/x/builtin/todos",
					"/x/builtin/motions",
				]) {
					await check(
						[
							"src/routes/(app)/x/[ns]/[name]/[...path]/+page.ts",
							"src/routes/(app)/x/[ns]/[name]/[...path]/+page.server.ts",
						],
						`the plugin page ${path}`,
						path,
					);
				}
				await check(
					["src/routes/sitemaps/[ns]/[name]/[file]/+server.ts"],
					"the plugin sitemap",
					"/sitemaps/builtin/motions/motions-1.xml",
				);
			}

			// Remote functions: the pages that call them, and the answers they send to the browser.
			const remote: { name: string; text: string; path: string }[] = [];
			let visited = "";
			const pending: Promise<void>[] = [];
			page.on("response", (response) => {
				if (!response.url().includes("/_app/remote/")) return;
				const name = new URL(response.url()).pathname.split("/").pop() ?? "";
				const path = visited;
				pending.push(
					response
						.text()
						.then((text) => {
							remote.push({ name, text, path });
						})
						.catch(() => {}),
				);
			});
			const pages =
				reader.level === "admin"
					? [
							"/admin/webhooks",
							"/admin/seo",
							`/protocols/${seeded.slug}`,
							`/protocols/${seeded.slug}/history`,
							`/meeting-types/${seeded.typeId}`,
							"/x/builtin/todos",
						]
					: [
							"/protocols",
							`/protocols/${seeded.slug}`,
							`/protocols/${seeded.slug}/history`,
							`/meeting-types/${seeded.typeId}`,
							"/x/builtin/todos",
						];
			for (const path of pages) {
				visited = path;
				await page.goto(path);
				await page.waitForLoadState("networkidle");
			}
			await Promise.all(pending);
			// An admin may read every internal part, so the panels of plugins beside the protocol show it to them.
			const mayShowInternal = (answer: { name: string; path: string }) =>
				reader.level === "admin" &&
				answer.name === "callPluginAction" &&
				answer.path === `/protocols/${seeded.slug}`;
			for (const answer of remote) {
				if (checksAnswers && !mayShowInternal(answer)) {
					leaks.push(
						...leaksIn(`the remote function ${answer.name}`, answer.text),
					);
				}
			}
			for (const entry of REMOTE_ENTRIES) {
				// A remote file is covered when a page of this level calls one of the functions it exports.
				if (
					remoteFunctionsOf(entry).some((name) =>
						remote.some((answer) => answer.name === name),
					)
				) {
					covered.add(entry);
				}
			}

			// The answers a reader with internal access gets must really hold the internal text: the matrix is not empty.
			if (reader.level === "internal" || reader.level === "editorial") {
				const html = await (
					await page.request.get(`/protocols/${seeded.slug}`)
				).text();
				expect(html, "the internal reader sees the internal text").toContain(
					INTERNAL_MARKERS.heading,
				);
			}
			if (reader.level === "anonymous" || reader.level === "public") {
				const html = await (await page.request.get(seeded.publicPath)).text();
				expect(html, "the public page shows the public text").toContain(
					PUBLIC_MARKER,
				);
			}

			expect(leaks, "internal markers in answers to this reader").toEqual([]);
			const expected =
				reader.level === "admin"
					? [...REMOTE_ENTRIES]
					: [
							...TEXT_ENTRIES,
							...METADATA_ENTRIES,
							...PLUGIN_ENTRIES,
							...REMOTE_ENTRIES,
						];
			expect(
				expected.filter((entry) => !covered.has(entry)),
				"entries this run did not call",
			).toEqual([]);
		});
	}
});
