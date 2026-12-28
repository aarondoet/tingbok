import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, createServer, type Plugin } from "vite";
import { describe, expect, it } from "vitest";
import { i18n } from "../../server/vite-i18n.ts";
import { plugins } from "../../server/vite-plugins.ts";
import { PLUGIN_ENV_MODULE } from "../../src/lib/plugin-runtime/build/env.ts";

/** The repository root, where the plugin folders and the message catalogues live. */
const ROOT = join(import.meta.dirname, "../..");

/** An entry that only imports the virtual plugin modules; it lives outside the repository. */
function entry(): string {
	const dir = mkdtempSync(join(tmpdir(), "plugin-build-"));
	const file = join(dir, "entry.ts");
	writeFileSync(
		file,
		'import { manifests } from "virtual:plugins/manifests";\nexport const ids = manifests.map((m) => m.id);\n',
	);
	return file;
}

const env = (testRoutes: boolean) => ({
	TINGBOK_TEST_ROUTES: testRoutes ? "1" : "0",
});

/** Where the builds write the plugins' variables: other tests read the repository's own at the same time. */
const envRoot = mkdtempSync(join(tmpdir(), "plugin-env-"));

/** Stands in SvelteKit's place, after the plugin build: keeps the variables it would read at that moment. */
function reader() {
	const seen: string[] = [];
	const plugin: Plugin = {
		name: "test:reader",
		config: () => {
			seen.push(readFileSync(join(envRoot, PLUGIN_ENV_MODULE), "utf8"));
		},
	};
	return { seen, plugin };
}

describe("the plugin build in development", () => {
	it("picks up the sample plugin and the language packs in a test build and loads their manifests", async () => {
		const { seen, plugin } = reader();
		const server = await createServer({
			root: ROOT,
			configFile: false,
			logLevel: "silent",
			appType: "custom",
			server: { middlewareMode: true, hmr: false },
			plugins: [i18n(env(true)), plugins(env(true), { envRoot }), plugin],
		});
		try {
			expect(seen).toEqual([expect.stringContaining("CHAT_ALLOW_PRIVATE")]);
			const modules = (await server.ssrLoadModule(
				"virtual:plugins/manifests",
			)) as {
				manifests: { id: string; manifest: { title: { key: string } } }[];
			};
			expect(
				modules.manifests.map((m) => [m.id, m.manifest.title.key]),
			).toEqual([
				["builtin:people", "plugin_builtin_people_title"],
				["builtin:attendance", "plugin_builtin_attendance_title"],
				["builtin:printer", "plugin_builtin_printer_title"],
				["builtin:mail", "plugin_builtin_mail_title"],
				["builtin:calendar", "plugin_builtin_calendar_title"],
				["builtin:meetings", "plugin_builtin_meetings_title"],
				["builtin:todos", "plugin_builtin_todos_title"],
				["builtin:motions", "plugin_builtin_motions_title"],
				["builtin:search", "plugin_builtin_search_title"],
				["builtin:retention", "plugin_builtin_retention_title"],
				["fixture:sample", "plugin_fixture_sample_title"],
				["fixture:pack-a", "plugin_fixture_pack_a_title"],
				["fixture:pack-b", "plugin_fixture_pack_b_title"],
				["example:surface", "plugin_example_surface_title"],
				["roadmap:import", "plugin_roadmap_import_title"],
				["roadmap:chat", "plugin_roadmap_chat_title"],
				["roadmap:suggest", "plugin_roadmap_suggest_title"],
			]);
			const migrations = (await server.ssrLoadModule(
				"virtual:plugins/migrations",
			)) as {
				migrations: { id: string }[];
			};
			expect(migrations.migrations.map((m) => m.id)).toEqual([
				"builtin:people",
				"builtin:attendance",
				"builtin:printer",
				"builtin:mail",
				"builtin:calendar",
				"builtin:meetings",
				"builtin:todos",
				"builtin:motions",
				"builtin:search",
				"builtin:retention",
				"fixture:sample",
			]);
		} finally {
			await server.close();
		}
	});

	it("leaves the sample plugin out of other builds, which still have the built-in plugins", async () => {
		const { seen, plugin } = reader();
		const server = await createServer({
			root: ROOT,
			configFile: false,
			logLevel: "silent",
			appType: "custom",
			server: { middlewareMode: true, hmr: false },
			plugins: [i18n(env(false)), plugins(env(false), { envRoot }), plugin],
		});
		try {
			// The test before this one left its variables in the file.
			expect(seen).toEqual([expect.not.stringContaining("CHAT_ALLOW_PRIVATE")]);
			const modules = (await server.ssrLoadModule(
				"virtual:plugins/manifests",
			)) as {
				manifests: { id: string }[];
			};
			expect(modules.manifests.map((m) => m.id)).toEqual([
				"builtin:people",
				"builtin:attendance",
				"builtin:printer",
				"builtin:mail",
				"builtin:calendar",
				"builtin:meetings",
				"builtin:todos",
				"builtin:motions",
				"builtin:search",
				"builtin:retention",
			]);
		} finally {
			await server.close();
		}
	});
});

describe("the plugin build", () => {
	it("bundles the sample plugin's manifest, entries and messages into a test build", async () => {
		const out = mkdtempSync(join(tmpdir(), "plugin-out-"));
		await build({
			root: ROOT,
			configFile: false,
			logLevel: "silent",
			plugins: [i18n(env(true)), plugins(env(true), { envRoot })],
			build: {
				ssr: entry(),
				outDir: out,
				emptyOutDir: true,
				minify: false,
				rollupOptions: { external: [/^@tingbok\//, /^valibot/, /^semver/] },
			},
		});
		const bundle = readdirSync(out)
			.map((name) => readFileSync(join(out, name), "utf8"))
			.join("\n");
		expect(bundle).toContain("plugin_fixture_sample_title");
		expect(bundle).toContain('"fixture:sample"');
	});

	it.each([
		["browser", false],
		["server", true],
	])(
		"gives a plugin with its own node_modules the app's copies in the %s build",
		async (_name, ssr) => {
			const dir = mkdtempSync(join(tmpdir(), "plugin-copies-"));
			const names = ["@codemirror/state", "prosemirror-state", "own-library"];
			for (const name of names) {
				const folder = join(dir, "node_modules", name);
				mkdirSync(folder, { recursive: true });
				writeFileSync(
					join(folder, "package.json"),
					JSON.stringify({ name, type: "module", exports: "./index.js" }),
				);
				writeFileSync(
					join(folder, "index.js"),
					`export const EditorState = "the plugin's copy of ${name}";\n`,
				);
			}
			const file = join(dir, "entry.js");
			writeFileSync(
				file,
				names
					.map((name, i) => `export { EditorState as e${i} } from "${name}";\n`)
					.join(""),
			);
			const result = await build({
				root: ROOT,
				configFile: false,
				logLevel: "silent",
				plugins: [i18n(env(true)), plugins(env(true), { envRoot })],
				ssr: { noExternal: true },
				build: {
					write: false,
					minify: false,
					...(ssr
						? { ssr: file }
						: { lib: { entry: file, formats: ["es"] as const } }),
				},
			});
			const code = [result]
				.flat()
				.flatMap((built) => ("output" in built ? built.output : []))
				.map((part) => (part.type === "chunk" ? part.code : ""))
				.join("\n");
			expect(code).toContain("the plugin's copy of own-library");
			expect(code).not.toContain("the plugin's copy of @codemirror/state");
			expect(code).not.toContain("the plugin's copy of prosemirror-state");
		},
	);
});
