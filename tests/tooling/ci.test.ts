import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(".github/workflows/ci.yml", "utf8");

describe("ci.yml", () => {
	it("runs e2e in the Playwright image of the installed @playwright/test version", () => {
		const { version } = JSON.parse(
			readFileSync("node_modules/@playwright/test/package.json", "utf8"),
		) as { version: string };
		const tags = [
			...workflow.matchAll(/mcr\.microsoft\.com\/playwright:v([\d.]+)-/g),
		].map((match) => match[1]);
		expect(tags.length).toBeGreaterThan(0);
		expect(new Set(tags)).toEqual(new Set([version]));
	});

	it("requires exactly its jobs in the master ruleset (except the tag-only jobs release:publish and build:builder-image)", () => {
		const names = [...workflow.matchAll(/^ {4}name: (\S+)$/gm)]
			.map((match) => match[1])
			.filter(
				(name) => name !== "release:publish" && name !== "build:builder-image",
			);
		const ruleset = JSON.parse(
			readFileSync(".github/rulesets/master.json", "utf8"),
		) as {
			rules: {
				type: string;
				parameters?: { required_status_checks?: { context: string }[] };
			}[];
		};
		const required = ruleset.rules
			.find((rule) => rule.type === "required_status_checks")!
			.parameters!.required_status_checks!.map((check) => check.context);
		expect(required.toSorted()).toEqual(names.toSorted());
	});
});
