import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint();

async function ruleIds(filePath: string, code: string): Promise<string[]> {
	const [result] = await eslint.lintText(code, { filePath });
	return result!.messages.map((message) => message.ruleId ?? message.message);
}

describe("banned APIs", () => {
	it.each([
		[
			"src/lib/foo.ts",
			"export const now = new Date();\n",
			"no-restricted-globals",
		],
		[
			"src/lib/foo.ts",
			"export const now = Date.now();\n",
			"no-restricted-globals",
		],
		[
			"src/lib/foo.ts",
			"export const now = globalThis.Date.now();\n",
			"no-restricted-properties",
		],
		[
			"src/routes/+page.svelte",
			'<script lang="ts">\n\tconst d = new Date();\n</script>\n\n<p>{d}</p>\n',
			"no-restricted-globals",
		],
		[
			"src/lib/foo.ts",
			'import moment from "moment";\nexport { moment };\n',
			"no-restricted-imports",
		],
		[
			"src/lib/foo.ts",
			'import dayjs from "dayjs";\nexport { dayjs };\n',
			"no-restricted-imports",
		],
		[
			"src/lib/foo.ts",
			'import { twMerge } from "tailwind-merge";\nexport { twMerge };\n',
			"no-restricted-imports",
		],
		[
			"src/lib/foo.ts",
			'import { x } from "$lib/x.ts";\nexport { x };\n',
			"no-restricted-imports",
		],
		[
			"src/routes/+page.ts",
			'import { x } from "$lib";\nexport { x };\n',
			"no-restricted-imports",
		],
		[
			"src/lib/foo.ts",
			"export const tz = process.env.TZ;\n",
			"no-restricted-syntax",
		],
		[
			"src/lib/foo.ts",
			'export const tz = process.env["TZ"];\n',
			"no-restricted-syntax",
		],
		[
			"src/lib/foo.ts",
			"const { TZ } = process.env;\nexport { TZ };\n",
			"no-restricted-syntax",
		],
		[
			"src/lib/server/jobs.ts",
			"setInterval(() => {}, 1000);\n",
			"no-restricted-globals",
		],
		[
			"src/lib/server/jobs.ts",
			'import cron from "node-cron";\nexport { cron };\n',
			"no-restricted-imports",
		],
		[
			"src/lib/server/limit.ts",
			'import { RateLimiterMemory } from "rate-limiter-flexible";\nexport { RateLimiterMemory };\n',
			"no-restricted-imports",
		],
		[
			"src/lib/server/jobs.ts",
			"export const now = new Date();\n",
			"no-restricted-globals",
		],
		[
			"src/lib/server/x.ts",
			'export const r = await fetch("https://example.org");\n',
			"no-restricted-globals",
		],
		[
			"src/lib/server/x.ts",
			'export const r = await globalThis.fetch("https://example.org");\n',
			"no-restricted-properties",
		],
		[
			"src/lib/server/x.ts",
			"export const r = sql`select 1`;\n",
			"tingbok/require-raw-sql-reason",
		],
		[
			"src/lib/server/x.ts",
			"await db.execute(q);\n",
			"tingbok/require-raw-sql-reason",
		],
		["src/routes/+page.svelte", "<p>Hello</p>\n", "tingbok/no-svelte-raw-text"],
		[
			"src/lib/server/jobs/x.ts",
			"// raw-sql: test\nexport const q = sql`select pg_notify('c', 'p')`;\n",
			"tingbok/no-bus-transport",
		],
		[
			"src/lib/server/jobs/x.ts",
			"export const q = (client: Sql) => client.listen('c', () => {});\n",
			"tingbok/no-bus-transport",
		],
		[
			"src/lib/server/jobs/x.ts",
			'import { createPostgresBus } from "#lib/server/bus/postgres.ts";\nexport { createPostgresBus };\n',
			"no-restricted-imports",
		],
		[
			"src/routes/x/+server.ts",
			'import { createPostgresBus } from "../../lib/server/bus/postgres.ts";\nexport { createPostgresBus };\n',
			"no-restricted-imports",
		],
		[
			"src/lib/server/x.ts",
			'export const ok = user.groups.has("chair");\n',
			"tingbok/no-group-checks",
		],
		[
			"packages/plugin-sdk/src/x.ts",
			'export const ok = policy.hasGroup(actor, "admin");\n',
			"tingbok/no-group-checks",
		],
		[
			"src/routes/+page.svelte",
			'<script lang="ts">\n\tconst { groups } = $props();\n</script>\n\n<p>{groups.includes("admin")}</p>\n',
			"tingbok/no-group-checks",
		],
	])("%s: %j is reported by %s", async (filePath, code, expected) => {
		expect(await ruleIds(filePath, code)).toContain(expected);
	});
});

describe("allowed places", () => {
	it.each([
		[
			"src/lib/time/interop.ts",
			"export const toDate = (ms: number) => new Date(ms);\n",
		],
		["src/lib/time/timezone.ts", "export const tz = process.env.TZ;\n"],
		[
			"src/lib/server/http/fetch.ts",
			'export const r = await fetch("https://example.org");\n',
		],
		["src/lib/client/poll.ts", "setInterval(() => {}, 1000);\n"],
		[
			"src/lib/server/bus/postgres.ts",
			"// raw-sql: pg_notify\nexport const q = sql`select pg_notify(${c}, ${p})`;\nexport const l = (client: Sql) => client.listen('c', () => {});\n",
		],
		[
			"src/lib/server/bus/index.ts",
			'import { createPostgresBus } from "./postgres.ts";\nexport { createPostgresBus };\n',
		],
		["src/lib/server/x.test.ts", "server.listen(0, '127.0.0.1');\n"],
		[
			"src/lib/server/x.ts",
			"// raw-sql: advisory lock\nexport const r = sql`select 1`;\n",
		],
		["src/lib/foo.ts", 'import { x } from "#lib/x.ts";\nexport { x };\n'],
		[
			"src/lib/server/permissions/policy.ts",
			'export const admin = user.groups.has("admin");\n',
		],
		[
			"src/lib/server/x.test.ts",
			'expect(user.groups.has("admin")).toBe(true);\n',
		],
		[
			"src/lib/components/Greeting.svelte",
			'<script lang="ts">\n\tconst { m } = $props();\n</script>\n\n<p>{m.hello()}</p>\n',
		],
	])("%s: %j passes", async (filePath, code) => {
		expect(await ruleIds(filePath, code)).toEqual([]);
	});

	it("still bans Date in the fetch wrapper", async () => {
		expect(
			await ruleIds(
				"src/lib/server/http/fetch.ts",
				"export const d = new Date();\n",
			),
		).toContain("no-restricted-globals");
	});

	it("still bans setInterval in the time module's server neighbours", async () => {
		expect(
			await ruleIds("src/lib/server/time.ts", "setInterval(() => {}, 1);\n"),
		).toContain("no-restricted-globals");
	});
});

describe("ignored paths", () => {
	it.each([
		"src/lib/i18n/generated/en.ts",
		"src/plugins/builtin/todos/i18n.gen.ts",
		".svelte-kit/output/server/index.js",
		"build/index.js",
		".dev/seed/seed.js",
		"coverage/lcov-report/prettify.js",
	])("%s is not linted", async (filePath) => {
		expect(await eslint.isPathIgnored(filePath)).toBe(true);
	});
});
