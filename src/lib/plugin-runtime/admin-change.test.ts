import { describe, expect, it } from "vitest";
import { changeOf, changePath } from "./admin-change.ts";

const known = ["fixture:alpha", "fixture:beta", "fixture:gamma"].map((id) => ({
	id,
}));
const queryOf = (path: string) =>
	new URL(path, "http://localhost").searchParams;

describe("a plugin change in the admin page's URL", () => {
	it("carries an enable or a disable with the plugins that followed it", () => {
		for (const enabled of [true, false]) {
			const change = {
				id: "fixture:alpha",
				enabled,
				also: ["fixture:beta", "fixture:gamma"],
			};
			const path = changePath(change);
			expect(path.startsWith("/admin/plugins?")).toBe(true);
			expect(changeOf(queryOf(path), known)).toEqual(change);
		}
	});

	it("reports nothing without a change, or for a plugin that is not listed", () => {
		expect(changeOf(new URLSearchParams(), known)).toBeUndefined();
		expect(
			changeOf(new URLSearchParams({ enabled: "fixture:nowhere" }), known),
		).toBeUndefined();
	});

	it("leaves out followers that are not listed", () => {
		const query = new URLSearchParams([
			["disabled", "fixture:alpha"],
			["also", "Call this number"],
			["also", "fixture:beta"],
		]);
		expect(changeOf(query, known)?.also).toEqual(["fixture:beta"]);
	});
});
