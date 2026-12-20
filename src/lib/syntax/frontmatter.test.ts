import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import {
	type FieldDef,
	FrontMatterSchemaError,
	type MeetingTypeDefinition,
	type PluginClaim,
	claimsBeyondDeclared,
	effectiveSchema,
	unclaimedKeys,
} from "./frontmatter.ts";

const label = { en: "Label", de: "Bezeichnung" };

/** A declared field with the given kind; optional and without choices unless the test says so. */
function field(
	kind: FieldDef["kind"],
	extra: Partial<FieldDef> = {},
): FieldDef {
	return { key: kind, label, kind, required: false, ...extra };
}

function typeOf(...fields: FieldDef[]): MeetingTypeDefinition {
	return { short: "bm", fields };
}

/** The schema of a type, parsed; a failure is returned as `undefined` with its issues. */
function parse(
	type: MeetingTypeDefinition,
	data: unknown,
	claims?: readonly PluginClaim[],
) {
	return v.safeParse(effectiveSchema(type, claims), data);
}

const base = { date: "2026-12-24" };

describe("core keys", () => {
	it("reads a day and a day with its time as Temporal values", () => {
		const day = parse(typeOf(), base);
		expect(day.success).toBe(true);
		expect(day.output).toMatchObject({
			date: Temporal.PlainDate.from("2026-12-24"),
		});

		const moment = parse(typeOf(), { date: "2026-12-24 18:30" });
		expect(moment.output).toMatchObject({
			date: Temporal.PlainDateTime.from("2026-12-24T18:30"),
		});
	});

	it("requires the date and refuses a date that does not exist or uses another form", () => {
		expect(parse(typeOf(), {}).success).toBe(false);
		expect(parse(typeOf(), { date: "2026-02-30" }).success).toBe(false);
		expect(parse(typeOf(), { date: "2026-12-24T18:30" }).success).toBe(false);
		expect(parse(typeOf(), { date: "2026-12-24 25:00" }).success).toBe(false);
		expect(parse(typeOf(), { date: 20261224 }).success).toBe(false);
	});

	it("reads an end as a day, a day with its time or a time on the start date", () => {
		expect(
			parse(typeOf(), { ...base, end: "2026-12-25" }).output,
		).toMatchObject({ end: Temporal.PlainDate.from("2026-12-25") });
		expect(
			parse(typeOf(), { ...base, end: "2026-12-25 09:15" }).output,
		).toMatchObject({ end: Temporal.PlainDateTime.from("2026-12-25T09:15") });
		expect(parse(typeOf(), { ...base, end: "09:15" }).output).toMatchObject({
			end: Temporal.PlainTime.from("09:15"),
		});
		expect(parse(typeOf(), { ...base, end: "9.15" }).success).toBe(false);
		expect(parse(typeOf(), { ...base, end: "25:00" }).success).toBe(false);
	});

	it("keeps a title optional and a string", () => {
		expect(parse(typeOf(), { ...base, title: "Board" }).success).toBe(true);
		expect(parse(typeOf(), { ...base, title: 3 }).success).toBe(false);
	});

	it("preserves keys nobody claims, including the retired type key", () => {
		const result = parse(typeOf(), { ...base, type: "bm", colour: "red" });
		expect(result.success).toBe(true);
		expect(result.output).toMatchObject({ type: "bm", colour: "red" });
		expect(
			unclaimedKeys({ ...base, type: "bm", colour: "red" }, typeOf()),
		).toEqual(["type", "colour"]);
	});

	it("reports no unclaimed keys for data that is not a mapping", () => {
		expect(unclaimedKeys(undefined, typeOf())).toEqual([]);
		expect(unclaimedKeys(null, typeOf())).toEqual([]);
		expect(unclaimedKeys(["a"], typeOf())).toEqual([]);
		expect(unclaimedKeys("date", typeOf())).toEqual([]);
	});

	it("does not report a core key, a declared field or a claimed key as unclaimed", () => {
		const type = typeOf(field("text", { key: "location" }));
		const claims: PluginClaim[] = [
			{
				pluginId: "builtin:attendance",
				keys: { attendees: v.array(v.string()) },
			},
		];
		expect(
			unclaimedKeys(
				{ date: "x", end: "x", title: "x", location: "x", attendees: [] },
				type,
				claims,
			),
		).toEqual([]);
	});
});

describe("declared fields", () => {
	it("text: a non-blank string when required, any string when optional", () => {
		expect(
			parse(typeOf(field("text", { required: true })), {
				...base,
				text: "Hall",
			}).success,
		).toBe(true);
		expect(
			parse(typeOf(field("text", { required: true })), { ...base, text: "  " })
				.success,
		).toBe(false);
		expect(parse(typeOf(field("text", { required: true })), base).success).toBe(
			false,
		);
		expect(parse(typeOf(field("text")), base).success).toBe(true);
		expect(parse(typeOf(field("text")), { ...base, text: "" }).success).toBe(
			true,
		);
		expect(parse(typeOf(field("text")), { ...base, text: 4 }).success).toBe(
			false,
		);
	});

	it("longtext: several lines are a string like any other", () => {
		const longtext = field("longtext", { required: true });
		expect(
			parse(typeOf(longtext), { ...base, longtext: "a\nb\n" }).success,
		).toBe(true);
		expect(parse(typeOf(longtext), { ...base, longtext: "" }).success).toBe(
			false,
		);
	});

	it("number: a finite number, never a string", () => {
		const number = field("number");
		expect(parse(typeOf(number), { ...base, number: 3.5 }).success).toBe(true);
		expect(parse(typeOf(number), { ...base, number: "3" }).success).toBe(false);
		expect(parse(typeOf(number), { ...base, number: Number.NaN }).success).toBe(
			false,
		);
		expect(
			parse(typeOf(number), { ...base, number: Number.POSITIVE_INFINITY })
				.success,
		).toBe(false);
		expect(
			parse(typeOf(field("number", { required: true })), base).success,
		).toBe(false);
	});

	it("bool: YAML booleans only", () => {
		const bool = field("bool");
		expect(parse(typeOf(bool), { ...base, bool: true }).success).toBe(true);
		expect(parse(typeOf(bool), { ...base, bool: "yes" }).success).toBe(false);
	});

	it("date: a day, read as a PlainDate", () => {
		// The key `date` is the core key, so the declared field takes another name.
		const day = field("date", { key: "day", required: true });
		const parsed = parse(typeOf(day), { ...base, day: "2026-01-31" });
		expect(parsed.output).toMatchObject({
			day: Temporal.PlainDate.from("2026-01-31"),
		});
		expect(parse(typeOf(day), { ...base, day: "2026-02-30" }).success).toBe(
			false,
		);
		expect(
			parse(typeOf(day), { ...base, day: "2026-01-31 10:00" }).success,
		).toBe(false);
		expect(parse(typeOf(day), base).success).toBe(false);
		expect(parse(typeOf(field("date", { key: "day" })), base).success).toBe(
			true,
		);
	});

	it("datetime: a day with its time, read as a PlainDateTime", () => {
		const datetime = field("datetime");
		const parsed = parse(typeOf(datetime), {
			...base,
			datetime: "2026-01-31 08:00",
		});
		expect(parsed.output).toMatchObject({
			datetime: Temporal.PlainDateTime.from("2026-01-31T08:00"),
		});
		expect(
			parse(typeOf(datetime), { ...base, datetime: "2026-01-31" }).success,
		).toBe(false);
		expect(
			parse(typeOf(datetime), { ...base, datetime: "2026-01-31T08:00" })
				.success,
		).toBe(false);
	});

	it("person: a handle as text, existence not checked yet", () => {
		const person = field("person", { required: true });
		expect(parse(typeOf(person), { ...base, person: "@jane" }).success).toBe(
			true,
		);
		expect(parse(typeOf(person), { ...base, person: "@a.b-c" }).success).toBe(
			true,
		);
		expect(parse(typeOf(person), { ...base, person: "jane" }).success).toBe(
			false,
		);
		expect(parse(typeOf(person), { ...base, person: "@" }).success).toBe(false);
		expect(parse(typeOf(person), { ...base, person: "@jane." }).success).toBe(
			false,
		);
		expect(parse(typeOf(person), { ...base, person: "" }).success).toBe(false);
		expect(parse(typeOf(field("person")), base).success).toBe(true);
	});

	it("persons: a list of handles, non-empty when required", () => {
		const persons = field("persons", { required: true });
		expect(
			parse(typeOf(persons), { ...base, persons: ["@jane", "@ola"] }).success,
		).toBe(true);
		expect(parse(typeOf(persons), { ...base, persons: [] }).success).toBe(
			false,
		);
		expect(parse(typeOf(persons), { ...base, persons: ["jane"] }).success).toBe(
			false,
		);
		expect(
			parse(typeOf(field("persons")), { ...base, persons: [] }).success,
		).toBe(true);
		expect(parse(typeOf(field("persons")), base).success).toBe(true);
	});

	it("enum: one of its options", () => {
		const choice = field("enum", {
			options: [
				{ value: "draft", label },
				{ value: "final", label },
			],
		});
		expect(parse(typeOf(choice), { ...base, enum: "final" }).success).toBe(
			true,
		);
		expect(parse(typeOf(choice), { ...base, enum: "other" }).success).toBe(
			false,
		);
		expect(parse(typeOf(choice), base).success).toBe(true);
	});

	it("refuses an enum without choices, naming the field", () => {
		expect(() => effectiveSchema(typeOf(field("enum")))).toThrow(
			FrontMatterSchemaError,
		);
		expect(() =>
			effectiveSchema(typeOf(field("enum", { options: [] }))),
		).toThrow(/the field "enum" is an enum without options/);
	});

	it("keeps the default out of the parsed value", () => {
		const parsed = parse(typeOf(field("text", { default: "Room 1" })), base);
		expect(parsed.output).not.toHaveProperty("text");
	});

	it("keeps a field's optional or required status", () => {
		const required = field("text", { required: true });
		expect(parse(typeOf(required), base).success).toBe(false);
	});
});

describe("plugin claims", () => {
	const attendees: PluginClaim = {
		pluginId: "builtin:attendance",
		keys: { attendees: v.pipe(v.array(v.string()), v.minLength(1)) },
	};

	it("merges the claimed keys into the schema, validated by the plugin", () => {
		expect(
			parse(typeOf(), { ...base, attendees: ["@jane"] }, [attendees]).success,
		).toBe(true);
		expect(
			parse(typeOf(), { ...base, attendees: [] }, [attendees]).success,
		).toBe(false);
	});

	it("leaves out a claim on a key that the type declares, so the type's field is checked", () => {
		const place: PluginClaim = {
			pluginId: "builtin:meetings",
			keys: { location: v.optional(v.string()) },
		};
		const mixed: PluginClaim = {
			pluginId: "x:mixed",
			keys: { location: v.string(), extra: v.string() },
		};
		const type = typeOf(field("text", { key: "location", required: true }));
		// Without the filter the claim clashes with the declared field.
		expect(() => effectiveSchema(type, [place])).toThrow(
			FrontMatterSchemaError,
		);
		const claims = claimsBeyondDeclared([place, mixed], type);
		expect(
			claims.map((claim) => [claim.pluginId, Object.keys(claim.keys)]),
		).toEqual([["x:mixed", ["extra"]]]);
		expect(parse(type, { ...base }, claims).success).toBe(false);
		expect(
			parse(type, { ...base, location: "Hall", extra: "x" }, claims).success,
		).toBe(true);
		// A type that does not declare the key keeps the claim.
		expect(claimsBeyondDeclared([place], typeOf())).toEqual([place]);
	});

	it("does not validate a key that no enabled plugin claims", () => {
		expect(parse(typeOf(), { ...base, attendees: [] }).success).toBe(true);
	});

	it("refuses a claim on a core key, a declared field or a key another plugin claims", () => {
		const clashing: PluginClaim = {
			pluginId: "builtin:x",
			keys: { date: v.string(), location: v.string(), attendees: v.string() },
		};
		const other: PluginClaim = {
			pluginId: "builtin:y",
			keys: { attendees: v.string() },
		};
		const type = typeOf(field("text", { key: "location" }));
		expect(() => effectiveSchema(type, [clashing])).toThrow(
			FrontMatterSchemaError,
		);
		try {
			effectiveSchema(type, [clashing, other]);
		} catch (error) {
			expect(error).toBeInstanceOf(FrontMatterSchemaError);
			expect((error as FrontMatterSchemaError).problems).toEqual([
				'plugin builtin:x claims the core key "date"',
				'plugin builtin:x claims "location", which the type declares',
				'"attendees" is claimed by plugin builtin:x and plugin builtin:y',
			]);
		}
	});

	it("names both plugins when two of them claim the same key", () => {
		const first: PluginClaim = { pluginId: "a", keys: { x: v.string() } };
		const second: PluginClaim = { pluginId: "b", keys: { x: v.string() } };
		expect(() => effectiveSchema(typeOf(), [first, second])).toThrow(
			'"x" is claimed by plugin a and plugin b',
		);
	});
});

describe("compiling a meeting type", () => {
	it("names every clash in one error", () => {
		const type = typeOf(
			field("text", { key: "date" }),
			field("text", { key: "type" }),
			field("text", { key: "a" }),
			field("text", { key: "a" }),
			field("enum", { key: "e" }),
		);
		let thrown: unknown;
		try {
			effectiveSchema(type);
		} catch (error) {
			thrown = error;
		}
		expect(thrown).toBeInstanceOf(FrontMatterSchemaError);
		const error = thrown as FrontMatterSchemaError;
		expect(error.name).toBe("FrontMatterSchemaError");
		expect(error.problems).toEqual([
			'the field "e" is an enum without options',
			'the field "date" is a reserved key',
			'the field "type" is a reserved key',
			'the field "a" is declared twice',
		]);
		expect(error.message).toContain('meeting type "bm"');
	});

	it("refuses a declared field named as a core key or the retired type key", () => {
		expect(() =>
			effectiveSchema(typeOf(field("text", { key: "title" }))),
		).toThrow(/"title" is a reserved key/);
	});

	it("keeps unknown keys alongside the declared and core keys", () => {
		const result = parse(typeOf(field("text", { key: "location" })), {
			...base,
			location: "Hall",
			extra: { nested: true },
		});
		expect(result.output).toEqual({
			date: Temporal.PlainDate.from("2026-12-24"),
			location: "Hall",
			extra: { nested: true },
		});
	});
});
