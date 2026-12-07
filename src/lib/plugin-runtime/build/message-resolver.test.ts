import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CORE_PATHS } from "../../i18n/compiler/fs.ts";
import { messageResolver } from "./message-resolver.ts";

describe("messageResolver", () => {
	it("resolves a core message import to its compiled module under the root", () => {
		const plugin = messageResolver(() => "/repo");
		const resolve = plugin.resolveId as (id: string) => string | undefined;
		expect(resolve("virtual:i18n/m/plugin.title")).toBe(
			join("/repo", CORE_PATHS.out, "m/plugin.title.js"),
		);
	});

	it("leaves every other import to the module runner", () => {
		const plugin = messageResolver(() => "/repo");
		const resolve = plugin.resolveId as (id: string) => string | undefined;
		expect(resolve("./manifest.ts")).toBeUndefined();
	});

	it("reads the root when an import is resolved", () => {
		let root = "/first";
		const plugin = messageResolver(() => root);
		const resolve = plugin.resolveId as (id: string) => string | undefined;
		root = "/second";
		expect(resolve("virtual:i18n/m/x")).toBe(
			join("/second", CORE_PATHS.out, "m/x.js"),
		);
	});
});
