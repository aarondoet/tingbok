import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { perLanguage } from "../plugin/per-language.ts";
import { REDACTED } from "./redaction.ts";
import {
	applyPatch,
	changedKeys,
	maskSecrets,
	secretsSet,
	SettingsSchemaError,
	settingsFields,
	OFF,
	withoutSecrets,
} from "./settings-schema.ts";

const schema = v.object({
	host: v.pipe(
		v.string(),
		v.trim(),
		v.minLength(1),
		v.maxLength(80),
		v.title("mail.host.title"),
		v.description("mail.host.help"),
	),
	email: v.pipe(v.string(), v.email()),
	site: v.optional(v.pipe(v.string(), v.url(), v.metadata({ widget: "text" }))),
	owners: v.optional(
		v.pipe(v.string(), v.metadata({ widget: "people-group" })),
	),
	port: v.optional(
		v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(65535)),
		587,
	),
	ratio: v.pipe(v.number(), v.minValue(0)),
	secure: v.pipe(v.boolean(), v.metadata({ widget: "switch" })),
	mode: v.pipe(v.picklist(["plain", "tls"]), v.metadata({ widget: "radio" })),
	note: v.pipe(v.string(), v.metadata({ widget: "textarea" })),
	tags: v.array(v.string()),
	offsets: v.array(v.number()),
	smtp: v.object({
		user: v.string(),
		password: v.optional(v.pipe(v.string(), v.metadata({ secret: true }))),
	}),
	accounts: v.array(v.object({ label: v.string() })),
	token: v.nullable(
		v.pipe(v.string(), v.metadata({ secret: true, widget: "password" })),
	),
});

describe("settingsFields", () => {
	it("maps every supported kind to a field", () => {
		const fields = settingsFields(schema);
		const byKey = Object.fromEntries(fields.map((field) => [field.key, field]));
		expect(byKey.host).toMatchObject({
			kind: "text",
			format: "text",
			minLength: 1,
			maxLength: 80,
			title: "mail.host.title",
			description: "mail.host.help",
			optional: false,
			secret: false,
		});
		expect(byKey.email).toMatchObject({ kind: "text", format: "email" });
		expect(byKey.site).toMatchObject({
			kind: "text",
			format: "url",
			optional: true,
			widget: "text",
		});
		expect(byKey.owners).toMatchObject({
			kind: "text",
			widget: "people-group",
			optional: true,
		});
		expect(byKey.port).toMatchObject({
			kind: "number",
			integer: true,
			min: 1,
			max: 65535,
			optional: true,
		});
		expect(byKey.ratio).toMatchObject({
			kind: "number",
			integer: false,
			min: 0,
		});
		expect(byKey.secure).toMatchObject({ kind: "boolean", widget: "switch" });
		expect(byKey.mode).toMatchObject({
			kind: "choice",
			options: ["plain", "tls"],
			widget: "radio",
		});
		expect(byKey.note).toMatchObject({ kind: "text", widget: "textarea" });
		expect(byKey.tags).toMatchObject({ kind: "list", item: "text" });
		expect(byKey.offsets).toMatchObject({ kind: "list", item: "number" });
		expect(byKey.smtp).toMatchObject({ kind: "group" });
		expect(byKey.accounts).toMatchObject({ kind: "rows" });
		expect(byKey.token).toMatchObject({
			kind: "text",
			secret: true,
			optional: true,
			widget: "password",
		});
	});

	it("gives nested fields dotted paths", () => {
		const smtp = settingsFields(schema).find((field) => field.key === "smtp");
		expect(smtp?.kind === "group" && smtp.fields.map((f) => f.path)).toEqual([
			"smtp.user",
			"smtp.password",
		]);
	});

	it("maps a secret to a password field by default", () => {
		const fields = settingsFields(
			v.object({ key: v.pipe(v.string(), v.metadata({ secret: true })) }),
		);
		expect(fields[0]).toMatchObject({ kind: "text", secret: true });
	});

	it("rejects an unsupported kind with its path", () => {
		const error = (() => {
			try {
				settingsFields(v.object({ when: v.date() }));
			} catch (caught) {
				return caught;
			}
		})();
		expect(error).toBeInstanceOf(SettingsSchemaError);
		expect((error as SettingsSchemaError).issues).toEqual([
			{ path: "when", message: 'the kind "date" is not supported in settings' },
		]);
	});

	it("rejects an unsupported check, a bad secret flag and a widget that does not fit", () => {
		const issues = (candidate: v.GenericSchema) => {
			try {
				settingsFields(v.object({ field: candidate }));
			} catch (error) {
				return (error as SettingsSchemaError).issues.map(
					(issue) => issue.message,
				);
			}
			return [];
		};
		expect(issues(v.pipe(v.string(), v.hexadecimal()))).toEqual([
			'the check "hexadecimal" is not supported here',
		]);
		expect(issues(v.pipe(v.string(), v.metadata({ secret: "yes" })))).toEqual([
			"the secret flag must be true or false",
		]);
		expect(
			issues(v.pipe(v.boolean(), v.metadata({ widget: "textarea" }))),
		).toEqual(['the widget "textarea" does not fit this kind']);
		expect(
			issues(
				v.pipe(v.string(), v.metadata({ widget: 3 as unknown as string })),
			),
		).toEqual(["the widget must be a name"]);
		// The control of a plugin, by its full name, is for texts only.
		const own = { widget: "example:offices/holder" };
		expect(issues(v.pipe(v.string(), v.metadata(own)))).toEqual([]);
		expect(issues(v.pipe(v.number(), v.metadata(own)))).toEqual([
			'the widget "example:offices/holder" does not fit this kind',
		]);
		expect(issues(v.pipe(v.string(), v.metadata({ widget: "x" })))).toEqual([
			'the widget "x" does not fit this kind',
		]);
		expect(issues(v.pipe(v.number(), v.metadata({ widget: "text" })))).toEqual([
			'the widget "text" does not fit this kind',
		]);
		expect(
			issues(
				v.pipe(v.string(), v.metadata({ secret: true, widget: "textarea" })),
			),
		).toEqual(["a secret text is shown as a password"]);
		expect(
			issues(v.pipe(v.picklist(["a"]), v.metadata({ widget: "text" }))),
		).toEqual(['the widget "text" does not fit this kind']);
		expect(issues(v.pipe(v.object({}), v.metadata({ widget: "x" })))).toEqual([
			'the widget "x" does not fit this kind',
		]);
		expect(
			issues(v.pipe(v.array(v.string()), v.metadata({ widget: "x" }))),
		).toEqual(['the widget "x" does not fit this kind']);
		expect(issues(v.pipe(v.boolean(), v.metadata({ secret: true })))).toEqual([
			"a secret must be a text value",
		]);
		expect(issues(v.pipe(v.object({}), v.metadata({ secret: true })))).toEqual([
			"a secret must be a text value",
		]);
		expect(
			issues(v.pipe(v.array(v.string()), v.metadata({ secret: true }))),
		).toEqual(["a secret must be a text value"]);
		expect(
			issues(
				v.pipe(
					v.string(),
					v.metadata({ widget: "password" }),
					v.transform((s) => s),
				),
			),
		).toEqual(['the transformation "transform" is not supported in settings']);
		expect(issues(v.array(v.boolean()))).toEqual([
			'a list of "boolean" values is not supported',
		]);
		expect(
			issues(
				v.array(
					v.object({
						secret: v.pipe(v.string(), v.metadata({ secret: true })),
					}),
				),
			),
		).toEqual(["secret settings inside a list of objects are not supported"]);
		expect(issues(v.picklist(["a"]))).toEqual([]);
		expect(issues(v.pipe(v.string(), v.trim()))).toEqual([]);
	});

	it("maps a custom setting of any schema, only at the top of a scope and never a secret", () => {
		const custom = v.pipe(
			v.array(v.boolean()),
			v.check((list) => list.length < 3),
			v.metadata({ custom: true }),
		);
		expect(settingsFields(v.object({ list: v.optional(custom, []) }))).toEqual([
			{
				key: "list",
				path: "list",
				optional: true,
				secret: false,
				kind: "custom",
			},
		]);
		const issues = (candidate: v.GenericSchema) => {
			try {
				settingsFields(v.object({ field: candidate }));
			} catch (error) {
				return (error as SettingsSchemaError).issues.map(
					(issue) => issue.message,
				);
			}
			return [];
		};
		expect(issues(v.object({ inner: custom }))).toEqual([
			"only a setting of the scope itself can be custom",
		]);
		expect(
			issues(v.pipe(v.string(), v.metadata({ custom: true, secret: true }))),
		).toEqual(["a custom setting cannot be a secret"]);
		expect(issues(v.pipe(v.string(), v.metadata({ custom: "yes" })))).toEqual([
			"the custom flag must be true or false",
		]);
	});

	it("maps a value per language, a text or an object, and nothing else", () => {
		const fields = settingsFields(
			v.object({
				name: v.pipe(
					v.optional(perLanguage(v.pipe(v.string(), v.maxLength(80))), {}),
					v.title("t.name"),
				),
				mail: perLanguage(v.object({ subject: v.optional(v.string(), "") })),
			}),
		);
		expect(fields).toMatchObject([
			{
				key: "name",
				kind: "languages",
				optional: true,
				title: "t.name",
				item: { key: "", path: "name", kind: "text", maxLength: 80 },
			},
			{
				key: "mail",
				kind: "languages",
				item: {
					kind: "group",
					path: "mail",
					fields: [{ key: "subject", path: "mail.subject" }],
				},
			},
		]);
		const issuesOf = (candidate: v.GenericSchema) => {
			try {
				settingsFields(v.object({ field: candidate }));
			} catch (error) {
				return (error as SettingsSchemaError).issues;
			}
			return [];
		};
		expect(issuesOf(v.record(v.string(), v.string()))).toEqual([
			{
				path: "field",
				message: "a record is supported only as perLanguage(…)",
			},
		]);
		expect(issuesOf(perLanguage(v.array(v.string())))).toEqual([
			{
				path: "field",
				message: 'a "list" value per language is not supported',
			},
		]);
		expect(
			issuesOf(perLanguage(v.pipe(v.string(), v.metadata({ secret: true })))),
		).toEqual([
			{
				path: "field",
				message: "secret settings inside a list of objects are not supported",
			},
		]);
		expect(
			applyPatch(
				fields,
				{ name: { en: "Board", de: "Vorstand" } },
				{ name: { en: "Council" } },
			),
		).toEqual({ name: { en: "Council" } });
	});

	it("requires the scope to be an object", () => {
		expect(() =>
			settingsFields(
				v.string() as unknown as v.ObjectSchema<v.ObjectEntries, undefined>,
			),
		).toThrow(SettingsSchemaError);
	});

	it("rejects a picklist with non-string options", () => {
		const bad = Object.assign(v.picklist(["a"]), {
			options: [1],
		}) as unknown as v.GenericSchema;
		expect(() => settingsFields(v.object({ bad }))).toThrow(
			SettingsSchemaError,
		);
	});

	it("reads the title and description from a wrapped schema too", () => {
		const fields = settingsFields(
			v.object({
				wrapped: v.optional(
					v.pipe(v.string(), v.title("t.wrapped"), v.description("d.wrapped")),
				),
			}),
		);
		expect(fields[0]).toMatchObject({
			title: "t.wrapped",
			description: "d.wrapped",
			optional: true,
		});
	});

	it("reads a title given on the optional wrapper", () => {
		const fields = settingsFields(
			v.object({
				outer: v.pipe(
					v.optional(v.string()),
					v.title("t.outer"),
					v.description("d.outer"),
				),
			}),
		);
		expect(fields[0]).toMatchObject({
			title: "t.outer",
			description: "d.outer",
		});
	});

	it("takes a number's bounds from its checks, and a text without format", () => {
		const fields = settingsFields(
			v.object({
				n: v.pipe(v.number(), v.integer()),
				t: v.pipe(v.string(), v.minLength(3)),
			}),
		);
		expect(fields).toEqual([
			expect.objectContaining({ key: "n", kind: "number", integer: true }),
			expect.objectContaining({
				key: "t",
				kind: "text",
				format: "text",
				minLength: 3,
			}),
		]);
		expect(fields[0]).not.toHaveProperty("min");
		expect(fields[1]).not.toHaveProperty("maxLength");
	});

	it("accepts a secret inside a group", () => {
		const fields = settingsFields(
			v.object({
				group: v.object({
					token: v.pipe(v.string(), v.metadata({ secret: true })),
				}),
			}),
		);
		expect(secretsSet(fields, { group: { token: "x" } })).toEqual([
			"group.token",
		]);
	});
});

describe("value rules", () => {
	const fields = settingsFields(schema);
	const stored = {
		host: "mail.example",
		smtp: { user: "ann", password: "p1" },
		token: "t1",
		tags: ["a"],
	};

	it("lists the secrets that hold a value", () => {
		expect(secretsSet(fields, stored)).toEqual(["smtp.password", "token"]);
		expect(secretsSet(fields, { smtp: { user: "ann" } })).toEqual([]);
	});

	it("removes secrets from client values and masks them for the audit log", () => {
		expect(withoutSecrets(fields, stored)).toEqual({
			host: "mail.example",
			smtp: { user: "ann" },
			tags: ["a"],
		});
		expect(maskSecrets(fields, stored)).toEqual({
			host: "mail.example",
			smtp: { user: "ann", password: REDACTED },
			token: REDACTED,
			tags: ["a"],
		});
	});

	it("leaves a field alone when the patch does not name it, and clears one given as null", () => {
		const next = applyPatch(fields, stored, { host: undefined, token: null });
		expect(next.host).toBe("mail.example");
		expect(next).not.toHaveProperty("token");
		expect(next.smtp).toEqual({ user: "ann", password: "p1" });
	});

	it("keeps a blank secret and replaces one given", () => {
		expect(
			applyPatch(fields, stored, { smtp: { user: "bo", password: "" } }).smtp,
		).toEqual({
			user: "bo",
			password: "p1",
		});
		expect(
			applyPatch(fields, stored, { smtp: { password: "p2" } }).smtp,
		).toEqual({
			user: "ann",
			password: "p2",
		});
	});

	it("patches a group that is not stored yet, and replaces lists whole", () => {
		expect(applyPatch(fields, {}, { smtp: { user: "cy" } }).smtp).toEqual({
			user: "cy",
		});
		expect(applyPatch(fields, stored, { tags: ["x", "y"] }).tags).toEqual([
			"x",
			"y",
		]);
		expect(
			applyPatch(fields, stored, {
				smtp: "not an object" as unknown as v.InferOutput<v.GenericSchema>,
			}),
		).toMatchObject({
			smtp: "not an object",
		});
	});

	it("masks the secrets of a group that has no prototype", () => {
		const group = Object.assign(Object.create(null), {
			user: "ann",
			password: "p1",
		});
		expect(maskSecrets(fields, { smtp: group })).toEqual({
			smtp: { user: "ann", password: REDACTED },
		});
	});

	it("names the top-level keys that changed", () => {
		expect(
			changedKeys({ a: 1, b: { c: 2 } }, { a: 1, b: { c: 3 }, d: null }),
		).toEqual(["b", "d"]);
		expect(changedKeys({ a: [1, 2] }, { a: [1, 2] })).toEqual([]);
	});
});

describe("unset and off values", () => {
	const schema = v.object({
		enabled: v.optional(v.pipe(v.boolean(), v.metadata({ inherit: true }))),
		offsets: v.optional(
			v.pipe(v.array(v.number()), v.metadata({ inherit: true })),
		),
		repeat: v.optional(v.nullable(v.number()), 7),
		later: v.nullish(v.number()),
	});
	const fields = settingsFields(schema);

	it("marks a field that may be left to inherit, and a number that may be off", () => {
		expect(fields).toMatchObject([
			{ key: "enabled", kind: "boolean", inherit: true },
			{ key: "offsets", kind: "list", inherit: true },
			{ key: "repeat", kind: "number", nullable: true },
			{ key: "later", kind: "number", nullable: true },
		]);
		expect(fields[2]).not.toHaveProperty("inherit");
	});

	it("takes a time of day with the pattern that checks it", () => {
		const time = v.pipe(
			v.string(),
			v.regex(/^\d{2}:\d{2}$/),
			v.metadata({ widget: "time" }),
		);
		expect(settingsFields(v.object({ at: time }))).toMatchObject([
			{ kind: "text", widget: "time" },
		]);
	});

	it("stores off as null, and clears a field given as null", () => {
		const off = applyPatch(fields, {}, { repeat: OFF });
		expect(off).toEqual({ repeat: null });
		expect(v.parse(schema, off)).toMatchObject({ repeat: null });
		expect(applyPatch(fields, off, { repeat: null })).toEqual({});
		expect(v.parse(schema, {})).toEqual({ repeat: 7 });
	});

	it.each([
		[
			"a required boolean",
			v.object({ a: v.pipe(v.boolean(), v.metadata({ inherit: true })) }),
		],
		[
			"a number",
			v.object({
				a: v.optional(v.pipe(v.number(), v.metadata({ inherit: true }))),
			}),
		],
		[
			"a flag that is no boolean",
			v.object({
				a: v.optional(v.pipe(v.boolean(), v.metadata({ inherit: "yes" }))),
			}),
		],
	])("refuses inherit on %s", (_name, bad) => {
		expect(() => settingsFields(bad)).toThrow(SettingsSchemaError);
	});
});
