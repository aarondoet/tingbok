/**
 * The route inventory is complete: every route file, page load and remote function of the application
 * has an entry in `inventory.ts`, and every entry names a file that exists.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ROUTE_INVENTORY } from "./inventory.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));

/** The files that serve routes, page loads, layout loads and remote functions. */
const ROUTE_FILE =
	/^\+(server|page|page\.server|layout|layout\.server)\.ts$|\.remote\.ts$/;

/** Every such file under `src/`, as a path relative to the repository root. */
function discover(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return discover(path);
		return ROUTE_FILE.test(name) ? [relative(root, path)] : [];
	});
}

const files = discover(join(root, "src")).sort();

describe("the route inventory", () => {
	it("has an entry for every route file, page load and remote function", () => {
		const missing = files.filter((file) => !(file in ROUTE_INVENTORY));
		expect(
			missing,
			"add these files to tests/confidentiality/inventory.ts",
		).toEqual([]);
	});

	it("names only files that exist", () => {
		const stale = Object.keys(ROUTE_INVENTORY).filter(
			(file) => !files.includes(file),
		);
		expect(
			stale,
			"remove these entries from tests/confidentiality/inventory.ts",
		).toEqual([]);
	});

	it("says how every route that returns text or metadata is gated", () => {
		for (const [file, entry] of Object.entries(ROUTE_INVENTORY)) {
			expect(entry.gate.trim(), file).not.toBe("");
		}
	});

	it("lets document text out only through test routes, or through the gated reader", () => {
		for (const [file, entry] of Object.entries(ROUTE_INVENTORY)) {
			if (entry.returns !== "text") continue;
			// A universal load (`+page.ts`) only forwards the data of its server load, so that server
			// load is the file that must go through the gate.
			const gated = file.endsWith("/+page.ts")
				? file.replace(/\+page\.ts$/, "+page.server.ts")
				: file;
			const source = readFileSync(join(root, gated), "utf8");
			expect(
				source.includes("__TEST_ROUTES__") ||
					source.includes("readProtocolText") ||
					// The history readers of `protocol-access` check `core:history.read` themselves.
					source.includes("readVersion") ||
					// The export routes hand over to `exportProtocolPdf`, which reads through `readProtocolText`.
					(source.includes("pdfResponse") &&
						readFileSync(
							join(root, "src/lib/server/pdf/export.ts"),
							"utf8",
						).includes("readProtocolText")),
				gated,
			).toBe(true);
		}
	});
});

describe("indexing", () => {
	/** The files that opt a response into indexing: public pages and the downloads of public files. */
	const OPT_IN = [
		"src/lib/server/pdf/respond.ts",
		"src/lib/server/seo/handle.ts",
		"src/routes/(app)/protocols/[slug]/attachments/[name]/+server.ts",
		"src/routes/p/[type]/[slug]/+page.server.ts",
		"src/routes/p/x/[ns]/[name]/[...path]/+page.server.ts",
	];

	/** Every file of `src` that sets an `x-robots-tag` header. */
	function setters(dir: string): string[] {
		return readdirSync(dir).flatMap((name) => {
			const path = join(dir, name);
			if (statSync(path).isDirectory()) return setters(path);
			if (!/\.(ts|svelte)$/.test(name) || /\.test\.ts$/.test(name)) return [];
			return /["']x-robots-tag["']/i.test(readFileSync(path, "utf8"))
				? [relative(root, path)]
				: [];
		});
	}

	it("is opted into only by public pages and the downloads of public files; everything else is noindex", () => {
		expect(setters(join(root, "src")).sort()).toEqual([...OPT_IN].sort());
	});
});
