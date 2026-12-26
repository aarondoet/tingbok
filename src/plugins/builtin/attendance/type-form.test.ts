import { describe, expect, it } from "vitest";
import { formOf, settingsOfForm, type TypeForm } from "./type-form.ts";

const EMPTY = formOf({});
const read = (form: Partial<TypeForm>) => settingsOfForm({ ...EMPTY, ...form });

describe("the attendance section's form", () => {
	it("is empty without settings, and clears what is empty", () => {
		expect(EMPTY).toEqual({
			expectedGroup: "",
			maxProxies: "",
			quorumMin: "",
			quorumNum: "",
			quorumDen: "",
			quorumStrict: false,
			quorumWeighted: false,
		});
		expect(read({})).toEqual({
			settings: {
				expectedGroup: null,
				maxProxies: null,
				quorum: {
					min: null,
					num: null,
					den: null,
					strict: false,
					weighted: false,
				},
			},
		});
	});

	it("reads back what it stored", () => {
		const form: TypeForm = {
			expectedGroup: "G-1",
			maxProxies: "0",
			quorumMin: "3",
			quorumNum: "2",
			quorumDen: "3",
			quorumStrict: true,
			quorumWeighted: true,
		};
		expect(formOf(read(form).settings as never)).toEqual(form);
	});

	it("names the field that is not a number it may hold", () => {
		for (const maxProxies of ["two", "-1", "1.5", "101"]) {
			expect(read({ maxProxies })).toEqual({ problem: "max-proxies" });
		}
		expect(read({ quorumMin: "many" })).toEqual({ problem: "quorum-min" });
	});

	it("refuses a share with one number, more than the whole or of nothing", () => {
		for (const [quorumNum, quorumDen] of [
			["1", ""],
			["", "2"],
			["3", "2"],
			["0", "0"],
			["x", "2"],
		] as const) {
			expect(read({ quorumNum, quorumDen })).toEqual({
				problem: "quorum-share",
			});
		}
		expect(read({ quorumNum: "2", quorumDen: "2" })).not.toHaveProperty(
			"problem",
		);
	});
});
