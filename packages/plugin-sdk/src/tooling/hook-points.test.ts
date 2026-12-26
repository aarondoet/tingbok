import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SNAPSHOT_COMPILER_OPTIONS } from "./api-generate.ts";
import { unfiredHookPoints } from "./hook-points.ts";

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "plugin-points-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

const HOOKS = `
import type { Hooks } from "${join(import.meta.dirname, "../plugin/hooks.ts")}";
declare const hooks: Hooks;
declare const schema: never;
declare const payload: never;
`;

function unfired(body: string, declared: string[]): string[] {
	const path = join(dir, "server.ts");
	writeFileSync(path, HOOKS + body);
	const program = ts.createProgram([path], SNAPSHOT_COMPILER_OPTIONS);
	return unfiredHookPoints(program, dir, declared);
}

// Each test compiles the SDK's own sources, which takes longer beside the other tests.
describe("unfiredHookPoints", { timeout: 30_000 }, () => {
	it("accepts a handle that is kept in a variable and run", () => {
		expect(
			unfired(
				`const saved = hooks.defineHook("saved", schema);
				void hooks.run(saved as never, payload);`,
				["saved"],
			),
		).toEqual([]);
	});

	it("accepts handles that a helper defines and an object keeps", () => {
		expect(
			unfired(
				`function definePoints() {
					const define = (name: string) => hooks.defineHook(name, schema);
					return { saved: define("saved"), gone: define("gone") };
				}
				const points = definePoints();
				function emit(point: unknown) { void hooks.run(point as never, payload); }
				emit(points.saved);`,
				["saved", "gone"],
			),
		).toEqual(["gone"]);
	});

	it("reports a point the plugin only listens to itself", () => {
		expect(
			unfired(
				`const points = { saved: hooks.defineHook("saved", schema) };
				hooks.after(points.saved as never, () => undefined);
				const own = hooks.defineHook("own", schema);
				hooks.collect(own, () => undefined as never);`,
				["own"],
			),
		).toEqual(["own"]);
	});

	it("reports a point that is declared and never defined, whatever else has its name", () => {
		expect(
			unfired(
				`declare const jobs: { define(name: string): void; clear(): void };
				jobs.define("rebuild");
				jobs.clear();`,
				["rebuild"],
			),
		).toEqual(["rebuild"]);
	});

	it("accepts a handle that is used where it is defined", () => {
		expect(
			unfired(
				`void hooks.run(hooks.defineHook("saved", schema) as never, payload);`,
				["saved"],
			),
		).toEqual([]);
	});
});
