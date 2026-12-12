import { describe, expect, it } from "vitest";
import { chromiumArgs } from "./chromium.ts";

describe("chromiumArgs", () => {
	it("keeps Chromium's sandbox unless the configuration turns it off", () => {
		expect(chromiumArgs({ noSandbox: false })).toEqual([]);
		expect(chromiumArgs({ noSandbox: true })).toEqual(["--no-sandbox"]);
	});
});
