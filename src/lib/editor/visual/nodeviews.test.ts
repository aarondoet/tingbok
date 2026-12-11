import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { fieldsOf } from "./nodeviews.ts";

describe("fieldsOf", () => {
	it("gives each field of a schema the input it takes, through optional and nullable wrappers", () => {
		const schema = v.object({
			status: v.optional(v.picklist(["open", "done"]), "open"),
			urgent: v.optional(v.boolean()),
			points: v.nullable(v.number()),
			note: v.optional(v.nullable(v.string())),
			tags: v.array(v.string()),
		});
		expect(fieldsOf(schema)).toEqual([
			{ key: "status", kind: "choice", options: ["open", "done"] },
			{ key: "urgent", kind: "boolean", options: [] },
			{ key: "points", kind: "number", options: [] },
			{ key: "note", kind: "text", options: [] },
			{ key: "tags", kind: "text", options: [] },
		]);
	});

	it("gives no fields for a schema without entries", () => {
		expect(fieldsOf(undefined)).toEqual([]);
		expect(fieldsOf(v.string())).toEqual([]);
	});
});
