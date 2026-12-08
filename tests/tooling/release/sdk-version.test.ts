import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { syncSdkVersion } from "../../../scripts/release/version.ts";

describe("syncSdkVersion", () => {
	it("sets the SDK package's version to the app version, keeping the rest of its manifest", () => {
		const root = mkdtempSync(join(tmpdir(), "sdk-version-"));
		mkdirSync(join(root, "packages", "plugin-sdk"), { recursive: true });
		const file = join(root, "packages", "plugin-sdk", "package.json");
		writeFileSync(
			file,
			JSON.stringify({
				name: "@tingbok/plugin-sdk",
				version: "0.0.0",
				private: true,
			}),
		);
		syncSdkVersion(root, "1.2.3");
		expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
			name: "@tingbok/plugin-sdk",
			version: "1.2.3",
			private: true,
		});
		expect(readFileSync(file, "utf8")).toMatch(/\n$/);
	});

	it("leaves the file alone when the version already matches", () => {
		const root = mkdtempSync(join(tmpdir(), "sdk-version-"));
		mkdirSync(join(root, "packages", "plugin-sdk"), { recursive: true });
		const file = join(root, "packages", "plugin-sdk", "package.json");
		const text = '{"version":"2.0.0"}';
		writeFileSync(file, text);
		syncSdkVersion(root, "2.0.0");
		expect(readFileSync(file, "utf8")).toBe(text);
	});
});
