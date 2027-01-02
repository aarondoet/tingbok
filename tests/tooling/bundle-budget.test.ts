import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	budgetChecks,
	type ClientBuild,
	EDITOR_MODULE,
	PAGE_LIMIT,
	readChecks,
} from "../../scripts/bundle-budget.ts";

const page = (id: string, leaf: number, layouts: (number | undefined)[]) => ({
	id,
	page: { layouts, leaf },
});

/** A build with a root layout (0), a login page (2), the protocol page (3) and a test page (4). */
const build: ClientBuild = {
	entry: ["start.js", "app.js"],
	nodes: [["layout.js", "shared.js"], ["error.js"], ["login.js"], ["p.js"], []],
	routes: [
		page("/(app)/login", 2, [0, undefined]),
		page("/(app)/protocols/[slug]", 3, [0]),
		page("/(test)/test/visual", 4, [0]),
		{ id: "/healthz", page: null },
	],
	chunks: {
		[EDITOR_MODULE]: { file: "editors.js" },
		"src/plugins/builtin/todos/TodoPage.svelte": {
			file: "todo.js",
			imports: ["_shared", "_table"],
		},
		"plugins/polls/Poll.svelte": { file: "poll.js" },
		"src/plugins/builtin/todos/client.ts": { file: "client.js" },
		_shared: { file: "shared.js" },
		_table: { file: "table.js", imports: ["_shared"] },
	},
	texts: {
		"layout.js": { files: { en: "layout.en.js", de: "layout.de.js" } },
		"login.js": { files: { en: "login.en.js", de: "login.de.js" } },
	},
};
const sizeOf = (file: string) => (file.includes(".de.") ? 20 : 10);
const check = (input: ClientBuild, name: string) =>
	budgetChecks(input, sizeOf).find((entry) => entry.name === name);

describe("budgetChecks", () => {
	it("gives a page a limit for its code and the texts of the larger locale", () => {
		expect(check(build, "/login")).toEqual({
			name: "/login",
			path: [
				"start.js",
				"app.js",
				"layout.js",
				"shared.js",
				"login.js",
				"layout.de.js",
				"login.de.js",
			],
			gzip: true,
			limit: PAGE_LIMIT,
		});
	});

	it("has no limit for the page with the editors and for the plugins' components", () => {
		expect(check(build, "/protocols/[slug]")).not.toHaveProperty("limit");
		expect(check(build, "on demand: todos/TodoPage")).toEqual({
			name: "on demand: todos/TodoPage",
			path: ["todo.js", "table.js"],
			gzip: true,
		});
	});

	it("checks the app's pages and the plugins' components only", () => {
		expect(budgetChecks(build, sizeOf).map(({ name }) => name)).toEqual([
			"/login",
			"/protocols/[slug]",
			"on demand: polls/Poll",
			"on demand: todos/TodoPage",
		]);
	});

	it("fails when a page loads the editors at once", () => {
		const nodes = build.nodes.with(3, ["p.js", "editors.js"]);
		expect(() => budgetChecks({ ...build, nodes }, sizeOf)).toThrow(
			"/(app)/protocols/[slug] loads the editors before it is interactive",
		);
	});

	it("fails when the build is not as expected, instead of checking nothing", () => {
		expect(() => budgetChecks({ ...build, chunks: {} }, sizeOf)).toThrow(
			"no longer a chunk of its own",
		);
		expect(() => budgetChecks({ ...build, routes: [] }, sizeOf)).toThrow(
			"The build has no pages",
		);
		const chunks = {
			...build.chunks,
			"plugins/polls/Poll.svelte": { file: "poll.js", imports: ["_gone"] },
		};
		expect(() => budgetChecks({ ...build, chunks }, sizeOf)).toThrow(
			"no chunk for _gone",
		);
	});
});

describe("readChecks", () => {
	const output = (node: string) => {
		const root = mkdtempSync(join(tmpdir(), "bundle-budget-"));
		const files: Record<string, string> = {
			"package.json": '{"type":"module"}',
			"server/manifest-full.js":
				'export const manifest = { client: { imports: ["start.js"] }, routes: [{ id: "/(app)", page: { layouts: [], leaf: 0 } }] };',
			"server/nodes/0.js": node,
			"server/nodes/0.js.map": "{}",
			"server/i18n-sidecars.json":
				'{"page.js":{"files":{"en":"en.js","de":"de.js"},"keys":{}}}',
			"client/.vite/manifest.json": JSON.stringify({
				[EDITOR_MODULE]: { file: "editors.js" },
			}),
			"client/en.js": "short",
			"client/de.js": "a longer text in German",
		};
		for (const [path, content] of Object.entries(files)) {
			mkdirSync(dirname(join(root, path)), { recursive: true });
			writeFileSync(join(root, path), content);
		}
		return root;
	};

	it("reads SvelteKit's output without starting the pages' server code", async () => {
		const root = output(
			'throw new Error("started");\nexport const imports = ["page.js"];\n',
		);
		expect(await readChecks(root)).toEqual([
			{
				name: "/",
				path: ["start.js", "page.js", "de.js"].map((file) =>
					join(root, "client", file),
				),
				gzip: true,
				limit: PAGE_LIMIT,
			},
		]);
	});

	it("fails when a node does not list its imports", async () => {
		await expect(readChecks(output("export {};"))).rejects.toThrow(
			"nodes/0.js does not list its imports",
		);
	});
});
