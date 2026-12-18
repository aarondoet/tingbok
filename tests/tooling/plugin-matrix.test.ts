import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONFIGURATIONS, SURFACES } from "../matrix/configurations.ts";

/*
 * The plugin matrix (tests/matrix) covers the built-in plugins of `plugins.config.ts`: a new built-in
 * plugin must be added to a configuration, and a configuration names only built-in plugins.
 */

const builtIns = [
	...readFileSync("plugins.config.ts", "utf8").matchAll(
		/"src\/plugins\/builtin\/([\w-]+)"/g,
	),
].map((match) => `builtin:${match[1]}`);

describe("plugin matrix", () => {
	it("finds the built-in plugins in plugins.config.ts", () => {
		expect(builtIns.length).toBeGreaterThan(0);
	});

	it("covers every built-in plugin in at least one configuration", () => {
		const covered = new Set(CONFIGURATIONS.flatMap(({ plugins }) => plugins));
		expect(builtIns.filter((id) => !covered.has(id))).toEqual([]);
	});

	it("names only built-in plugins", () => {
		const known = new Set(builtIns);
		const unknown = CONFIGURATIONS.flatMap(({ plugins }) => plugins).filter(
			(id) => !known.has(id),
		);
		expect(unknown).toEqual([]);
		const surfaces = SURFACES.map(({ plugin }) => plugin).filter(
			(id) => !known.has(id),
		);
		expect(surfaces).toEqual([]);
	});

	it("has unique configuration names", () => {
		const names = CONFIGURATIONS.map(({ name }) => name);
		expect(new Set(names).size).toBe(names.length);
	});
});
