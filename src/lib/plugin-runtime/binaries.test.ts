import { describe, expect, it } from "vitest";
import { pluginBinaries } from "./binaries.ts";

describe("pluginBinaries", () => {
	const files = [
		{ id: "acme:tools", name: "node", path: process.execPath },
		{ id: "acme:tools", name: "gone", path: "build/plugin-binaries/x" },
	];

	it("gives a plugin the absolute path of its own program", () => {
		expect(pluginBinaries("acme:tools", files).path("node")).toBe(
			process.execPath,
		);
	});

	it("says so when the build has no such program", () => {
		const missing = /The program \w+ of [\w:]+ is not part of this build/;
		const { path } = pluginBinaries("acme:tools", files);
		expect(() => path("other")).toThrow(missing);
		expect(() => path("gone")).toThrow(missing);
		expect(() => pluginBinaries("acme:other", files).path("node")).toThrow(
			missing,
		);
		expect(() => pluginBinaries("acme:tools").path("node")).toThrow(missing);
	});
});
