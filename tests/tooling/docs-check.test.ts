import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { docFiles } from "../../scripts/docs-check.ts";
import { checkDocs } from "../../src/lib/docs/check.ts";

describe("the documentation's completeness check", () => {
	it("passes on this repository", () => {
		expect(
			execFileSync("node", ["scripts/docs-check.ts"], { encoding: "utf8" }),
		).toContain("The documentation is complete");
	});

	it("reads core's pages and the guide of every built-in plugin", () => {
		const { files, plugins } = docFiles(process.cwd());
		expect(plugins).toContain("builtin:todos");
		expect(files).toContainEqual(
			expect.objectContaining({ locale: "de", page: "webhooks" }),
		);
		expect(files).toContainEqual(
			expect.objectContaining({
				plugin: "builtin:todos",
				locale: "en",
				page: "todos",
			}),
		);
	});

	it.each(["en", "de"])("fails when a page is missing in %s", (locale) => {
		const { files, plugins } = docFiles(process.cwd());
		const left = files.filter(
			(file) =>
				file.locale !== locale ||
				(file.page !== "publishing" && file.page !== "todos"),
		);
		const problems = checkDocs(left, { plugins });
		expect(problems).toContain(`core ${locale}/publishing.md is missing`);
		expect(problems).toContain(`builtin:todos ${locale}/todos.md is missing`);
	});
});
