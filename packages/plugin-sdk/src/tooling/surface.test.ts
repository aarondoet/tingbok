import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { unrenderedParts } from "./surface.ts";

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "plugin-parts-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function write(files: Record<string, string>): void {
	for (const [file, text] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, file)), { recursive: true });
		writeFileSync(join(dir, file), text);
	}
}

const manifest = {
	id: "acme:budget",
	slots: [{ name: "entry.actions" }, { name: "entry.end" }],
	components: [{ name: "EntryRow" }],
} as const;

const missing = (over: object = {}) =>
	unrenderedParts({ ...manifest, ...over } as never, dir);

describe("unrenderedParts", () => {
	it("accepts what a component renders, wherever the attribute stands", () => {
		write({
			"Page.svelte": `<Slot name="acme:budget/entry.actions" />
				<Slot props={{ when: () => 1 > 0 }} name="acme:budget/entry.end" />`,
			"parts/Row.svelte":
				'<Replaceable component={Row} key="acme:budget/EntryRow" {props} />',
		});
		expect(missing()).toEqual([]);
	});

	it("reports what nothing renders, or only another tag, a dependency or another plugin's name", () => {
		write({
			"Page.svelte": `<Slot /><Input name="acme:budget/entry.actions" />
				<Slot name="other:plugin/entry.end" />`,
			"node_modules/x/Row.svelte":
				'<Replaceable key="acme:budget/EntryRow" {component} {props} />',
		});
		expect(missing()).toEqual([
			"slot entry.actions",
			"slot entry.end",
			"component EntryRow",
		]);
	});

	it("has nothing to say about a plugin that declares none", () => {
		expect(missing({ slots: undefined, components: undefined })).toEqual([]);
	});
});
