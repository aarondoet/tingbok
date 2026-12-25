import { describe, expect, it } from "vitest";
import { namesOf } from "./names.ts";

describe("namesOf", () => {
	it("reads a list and trims its names", () => {
		expect(namesOf('- Ada\n- " Grace "\n')).toEqual(["Ada", "Grace"]);
	});

	it("has no names for anything but a list", () => {
		expect(namesOf("Ada")).toEqual([]);
	});
});
