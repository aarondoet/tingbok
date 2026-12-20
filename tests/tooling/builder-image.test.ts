import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const dockerfile = readFileSync("Dockerfile", "utf8");
const example = readFileSync("docs/examples/plugin-build/Dockerfile", "utf8");

/** The text of one stage of the Dockerfile, from its FROM line to the next one. */
function stage(name: string): string {
	const start = dockerfile.indexOf(` AS ${name}\n`);
	if (start === -1) throw new Error(`no stage ${name}`);
	const next = dockerfile.indexOf("\nFROM ", start + 1);
	return dockerfile.slice(start, next === -1 ? undefined : next);
}

describe("the builder stage of the Dockerfile", () => {
	it("is the build stage plus git and tingbok-build", () => {
		expect(dockerfile).toMatch(/^FROM build AS builder$/m);
		expect(stage("builder")).toContain("git");
		expect(stage("builder")).toContain("/usr/local/bin/tingbok-build");
	});

	it("keeps git and the sources out of the runtime stages", () => {
		for (const name of ["slim", "default"]) {
			const text = stage(name);
			expect(text, name).not.toMatch(/install[^\n]*\bgit\b/);
			expect(text, name).not.toMatch(/COPY[^\n]*\b(src|scripts|packages)\b/);
		}
	});
});

describe("the example Dockerfile of the docs", () => {
	it("builds the plugins with the builder image of the same version and copies only build/", () => {
		expect(example).toContain(
			"FROM ghcr.io/aarondoet/tingbok:${TINGBOK_VERSION}-builder AS builder",
		);
		expect(example).toMatch(
			/RUN tingbok-build\s+\\?\s*--plugin github\.com\/acme\/tingbok-budget@v1\.2\.0/,
		);
		expect(example).toContain("COPY --from=builder /app/build /app/build");
	});
});

describe("the operator's guide", () => {
	it("shows the example Dockerfile as it is, without its comments", () => {
		const page = readFileSync("docs/en/installing-plugins.md", "utf8");
		const [, shown] = /```Dockerfile\n([\s\S]*?)```/.exec(page)!;
		const lines = (text: string) =>
			text
				.split("\n")
				.map((line) => line.trim())
				.filter((line) => line !== "" && !line.startsWith("#"));
		expect(lines(shown!)).toEqual(lines(example));
	});
});

describe("the build context", () => {
	it("leaves out a developer's plugins.local.ts, which names folders the image does not have", () => {
		const ignored = readFileSync(".dockerignore", "utf8").split("\n");
		expect(ignored).toContain("plugins.local.ts");
	});
});
