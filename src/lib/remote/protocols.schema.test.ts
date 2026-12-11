import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { CreateProtocol } from "./protocols.schema.ts";

useLocale("en");

const TYPE = "00000000-0000-4000-8000-0000000000c1";

describe("the create form", () => {
	it("reads the type, a real date and the start-now checkbox", () => {
		const parsed = v.parse(CreateProtocol, {
			typeId: TYPE,
			date: " 2026-12-24 ",
			startNow: true,
		});
		expect(parsed).toEqual({
			typeId: TYPE,
			date: Temporal.PlainDate.from("2026-12-24"),
			startNow: true,
		});
	});

	it("leaves the checkbox off when it is not ticked", () => {
		expect(
			v.parse(CreateProtocol, { typeId: TYPE, date: "2026-12-24" }).startNow,
		).toBe(false);
	});

	it("refuses a date that is not a calendar date, with a message", () => {
		for (const date of ["2026-02-31", "24.12.2026", "2026-1-5", ""]) {
			const result = v.safeParse(CreateProtocol, { typeId: TYPE, date });
			expect(result.success).toBe(false);
			expect(result.issues?.[0]?.message).toBe(
				"Enter a real date as YYYY-MM-DD.",
			);
		}
	});

	it("refuses a type that is not an id", () => {
		expect(
			v.safeParse(CreateProtocol, { typeId: "board", date: "2026-12-24" })
				.success,
		).toBe(false);
	});
});
