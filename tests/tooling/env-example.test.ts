import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { variables } from "../../src/env.ts";

const example = readFileSync(".env.example", "utf8");
const documented = new Set(
	[...example.matchAll(/^#?([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]),
);

describe(".env.example", () => {
	it("documents every variable the app declares", () => {
		const declared = Object.keys(variables).filter(
			(name) => !name.endsWith("_FILE"),
		);
		expect(declared.filter((name) => !documented.has(name))).toEqual([]);
	});

	it("documents the variables read outside src/env.ts", () => {
		for (const name of ["TZ", "PORT", "HOST", "ADDRESS_HEADER", "XFF_DEPTH"])
			expect(documented).toContain(name);
	});

	it("mentions no variable the app does not read", () => {
		const known = new Set([
			...Object.keys(variables),
			"TZ",
			"PORT",
			"HOST",
			// Read by adapter-node (the client address behind a proxy).
			"ADDRESS_HEADER",
			"XFF_DEPTH",
		]);
		expect([...documented].filter((name) => !known.has(name!))).toEqual([]);
	});
});
