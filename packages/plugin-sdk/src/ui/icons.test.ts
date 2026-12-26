import { describe, expect, it } from "vitest";
import { iconPath, icons } from "./icons.ts";

describe("iconPath", () => {
	it.each(Object.entries(icons))(
		"draws the icon %s of the set",
		(name, path) => {
			expect(iconPath(name)).toBe(path);
			// The set's own drawings pass the test for path data, so a plugin can copy one and change it.
			expect(iconPath(path)).toBe(path);
		},
	);

	it("takes the path data of a plugin's own drawing", () => {
		const path = "M2 2h12v12H2z m1.5-1.5e0 L4,4";
		expect(iconPath(path)).toBe(path);
	});

	it.each(["sparkles", "constructor", "", "Minutes", "m", 'M0 0"/><script>'])(
		"draws nothing for %j",
		(name) => {
			expect(iconPath(name)).toBeUndefined();
		},
	);
});
