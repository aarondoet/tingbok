import { describe, expect, it } from "vitest";
import { stableStringify } from "./payload.ts";
import { parseSourceKey } from "./source.ts";

describe("a source key", () => {
	it("splits into its plugin, kind and kind key", () => {
		expect(
			parseSourceKey("example:meetings/meeting:42", "example:meetings"),
		).toEqual({
			pluginId: "example:meetings",
			kind: "meeting",
			kindKey: "example:meetings/meeting",
		});
	});

	it("is refused when it has no kind and id, or belongs to another plugin", () => {
		expect(() =>
			parseSourceKey("example:meetings:42", "example:meetings"),
		).toThrow(RangeError);
		expect(() =>
			parseSourceKey("example:meetings/meeting:", "example:meetings"),
		).toThrow(RangeError);
		expect(() =>
			parseSourceKey("example:other/meeting:1", "example:meetings"),
		).toThrow("belongs to its plugin");
	});
});

describe("the deterministic text of a value", () => {
	it("sorts object keys, drops undefined members and reads a missing array item as null", () => {
		expect(stableStringify({ b: 1, a: [undefined, "x"], c: undefined })).toBe(
			'{"a":[null,"x"],"b":1}',
		);
		expect(stableStringify({ z: null, a: { y: true, x: false } })).toBe(
			'{"a":{"x":false,"y":true},"z":null}',
		);
	});
});
