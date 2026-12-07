import { expect, it } from "vitest";
import { cn, tv } from "./utils.ts";

it("merges conflicting classes, the later one winning", () => {
	expect(cn("px-2 py-1 text-sm", "px-4", undefined, false)).toBe(
		"py-1 text-sm px-4",
	);
});

it("builds variants and merges a class prop", () => {
	const button = tv({
		base: "min-h-control px-2 pointer-coarse:min-h-touch",
		variants: { color: { primary: "bg-primary-600", danger: "bg-danger-600" } },
		defaultVariants: { color: "primary" },
	});
	expect(button()).toBe(
		"min-h-control px-2 pointer-coarse:min-h-touch bg-primary-600",
	);
	expect(button({ color: "danger", class: "px-4" })).toBe(
		"min-h-control pointer-coarse:min-h-touch bg-danger-600 px-4",
	);
});
