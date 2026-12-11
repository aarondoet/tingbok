import { describe, expect, it } from "vitest";
import { attributesOf } from "./attributes.ts";

describe("attributesOf", () => {
	it("maps hast property names to HTML attributes", () => {
		expect(
			attributesOf({
				type: "element",
				tagName: "td",
				properties: {
					className: ["a", "b"],
					colSpan: 2,
					rowSpan: 1,
					href: "#x",
					checked: true,
					disabled: false,
					title: undefined,
				},
				children: [],
			}),
		).toEqual({
			class: "a b",
			colspan: 2,
			rowspan: 1,
			href: "#x",
			checked: true,
		});
	});

	it("maps htmlFor to for and lower-cases other names", () => {
		expect(
			attributesOf({
				type: "element",
				tagName: "label",
				properties: { htmlFor: ["x"], DataX: "1" },
				children: [],
			}),
		).toEqual({ for: "x", datax: "1" });
	});
});
