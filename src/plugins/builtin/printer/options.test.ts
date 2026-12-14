import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
	BUILT_IN_DEFAULTS,
	printOptionsSchema,
	resolvePrintOptions,
	type PrinterPolicy,
} from "./options.ts";

const policy = (overrides: Partial<PrinterPolicy> = {}): PrinterPolicy => ({
	defaults: {},
	userOverridable: ["copies", "sides", "colorMode"],
	maxCopies: 10,
	...overrides,
});

describe("resolvePrintOptions", () => {
	it("uses the built-in defaults when neither the printer nor the caller says otherwise", () => {
		expect(resolvePrintOptions(policy(), undefined, undefined)).toEqual(
			BUILT_IN_DEFAULTS,
		);
	});

	it("applies the printer's defaults over the built-in ones", () => {
		const resolved = resolvePrintOptions(
			policy({
				defaults: { sides: "two-sided-long-edge", media: "na_letter_8.5x11in" },
			}),
			undefined,
			undefined,
		);
		expect(resolved).toMatchObject({
			sides: "two-sided-long-edge",
			media: "na_letter_8.5x11in",
			copies: 1,
		});
	});

	it("lets a user setting and then a job choice override the printer's defaults, for the keys it allows", () => {
		const resolved = resolvePrintOptions(
			policy({ defaults: { colorMode: "color" } }),
			{ colorMode: "monochrome", copies: 2 },
			{ copies: 3, sides: "two-sided-short-edge" },
		);
		expect(resolved).toMatchObject({
			colorMode: "monochrome",
			copies: 3,
			// `sides` is allowed for the job, so the job's choice applies.
			sides: "two-sided-short-edge",
		});
	});

	it("ignores the keys the printer does not let users change, from the user and the job", () => {
		const resolved = resolvePrintOptions(
			policy({
				defaults: { orientation: "portrait" },
				userOverridable: ["copies"],
			}),
			{ orientation: "landscape", copies: 2 },
			{ orientation: "landscape", sides: "two-sided-long-edge" },
		);
		expect(resolved.orientation).toBe("portrait");
		expect(resolved.sides).toBe("one-sided");
		expect(resolved.copies).toBe(2);
	});

	it("clamps the copies to the printer's maximum and to at least one", () => {
		expect(
			resolvePrintOptions(policy({ maxCopies: 4 }), undefined, { copies: 50 })
				.copies,
		).toBe(4);
		expect(
			resolvePrintOptions(policy({ maxCopies: 0 }), undefined, { copies: 5 })
				.copies,
		).toBe(1);
		expect(resolvePrintOptions(policy(), undefined, { copies: 0 }).copies).toBe(
			1,
		);
	});

	it("skips a choice whose key is set to undefined", () => {
		const resolved = resolvePrintOptions(policy(), undefined, {
			sides: undefined,
		});
		expect(resolved.sides).toBe("one-sided");
	});
});

describe("printOptionsSchema", () => {
	it("accepts the option values and page ranges", () => {
		expect(
			v.safeParse(printOptionsSchema, {
				copies: 2,
				sides: "two-sided-long-edge",
				colorMode: "monochrome",
				media: "iso_a4_210x297mm",
				orientation: "landscape",
				pageRanges: "1-3,5",
				quality: "high",
			}).success,
		).toBe(true);
	});

	it("refuses a page range, a copy count or a picklist value it does not know", () => {
		expect(
			v.safeParse(printOptionsSchema, { pageRanges: "three" }).success,
		).toBe(false);
		expect(v.safeParse(printOptionsSchema, { copies: 0 }).success).toBe(false);
		expect(v.safeParse(printOptionsSchema, { copies: 1.5 }).success).toBe(
			false,
		);
		expect(v.safeParse(printOptionsSchema, { sides: "both" }).success).toBe(
			false,
		);
		expect(v.safeParse(printOptionsSchema, { media: "A4 paper" }).success).toBe(
			false,
		);
	});
});
