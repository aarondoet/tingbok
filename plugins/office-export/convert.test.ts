/* The limits around pandoc, with scripts in its place. `server.integration.test.ts` runs the real one. */
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
	ConversionLimitError,
	type ConverterOptions,
	createConverter,
} from "./convert.ts";

/** A folder with a program that does what `script` says once it knows its step: `to` is `json`, `docx` or `odt`. */
function programOf(script: string) {
	const folder = mkdtempSync(join(tmpdir(), "pandoc-"));
	const program = join(folder, "pandoc");
	writeFileSync(
		program,
		`#!/bin/sh
cd ${folder}
for arg in "$@"; do case "$arg" in --to=*) to="\${arg#--to=}";; esac; done
${script}`,
		{ mode: 0o755 },
	);
	return { folder, program };
}

const converter = (
	script: string,
	options: Omit<ConverterOptions, "program"> = {},
) => {
	const { folder, program } = programOf(script);
	return { folder, convert: createConverter({ program, ...options }) };
};

const read = `if [ $to = json ]; then cat > page; echo '{"meta":{},"blocks":[]}'; exit; fi`;
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("a conversion", () => {
	it("reads the page, and writes the document that was made of it", async () => {
		const { convert } = converter(`${read}
echo "$to: $(cat) $(cat page) | $*"`);
		const document = text(await convert("<main>x</main>", "odt"));
		expect(document).toContain('odt: {"meta":{},"blocks":[]} <div>x</div> |');
		expect(document).toContain("+RTS -M768M -RTS --sandbox --from=json");
	});

	it("gives the program no environment", async () => {
		const { convert } = converter(`${read}
env`);
		expect(text(await convert("x", "docx"))).not.toMatch(/HOME|DB_|SECRET/);
	});

	it("fails without quoting what the program said", async () => {
		const { convert } = converter("echo secret text >&2; exit 64");
		// More than fits into the pipe: the program ends without reading it.
		await expect(convert("x".repeat(1_000_000), "docx")).rejects.toThrow(
			/^pandoc failed with exit code 64$/,
		);
	});

	it("fails when the program cannot be started", async () => {
		const convert = createConverter({ program: "/nowhere/pandoc" });
		await expect(convert("x", "docx")).rejects.toThrow("ENOENT");
	});

	it("ends at its limits", async () => {
		const memory = converter("exit 251");
		await expect(memory.convert("x", "docx")).rejects.toThrow(
			new ConversionLimitError("pandoc ran out of memory"),
		);
		const time = converter("exec sleep 30", { timeoutMs: 100 });
		await expect(time.convert("x", "docx")).rejects.toThrow(
			new ConversionLimitError("pandoc was not finished in time"),
		);
	});
});

describe("the conversions at the same time", () => {
	/** Waits in the second step until the file `go` exists; `ran` has a line for each that got there. */
	const held = `${read}
echo x >> ran
while [ ! -e go ]; do sleep 0.02; done
cat ran`;
	const ran = (document: Uint8Array) =>
		text(document).trim().split("\n").length;

	it("are limited, and the others follow in turn", async () => {
		const { folder, convert } = converter(held, { size: 2 });
		const started = [1, 2, 3, 4].map(() => convert("x", "docx"));
		await vi.waitFor(() => expect(existsSync(join(folder, "ran"))).toBe(true));
		// Time for a third to start, if anything let it.
		await new Promise((resolve) => setTimeout(resolve, 200));
		writeFileSync(join(folder, "go"), "");
		const counts = (await Promise.all(started)).map(ran);
		expect(Math.min(...counts)).toBeLessThanOrEqual(2);
		expect(Math.max(...counts)).toBe(4);
		// The turns were given back: another one runs at once.
		expect(ran(await convert("x", "docx"))).toBe(5);
	});

	it("count the wait into the time of each", async () => {
		const { convert } = converter(held, { size: 1, timeoutMs: 300 });
		const begun = performance.now();
		const all = [1, 2, 3].map(() => convert("x", "docx"));
		for (const result of await Promise.allSettled(all)) {
			expect(result).toMatchObject({
				reason: expect.any(ConversionLimitError),
			});
		}
		// Far from the 900 ms that one after the other would take.
		expect(performance.now() - begun).toBeLessThan(800);
	});
});
