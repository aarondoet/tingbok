import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";
import rule from "../../../eslint/rules/require-raw-sql-reason.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({
	languageOptions: {
		parser: tseslint.parser,
		ecmaVersion: "latest",
		sourceType: "module",
	},
});

const missing = [{ messageId: "missingReason" }];

ruleTester.run("require-raw-sql-reason", rule, {
	valid: [
		"// raw-sql: advisory lock\nconst r = sql`select pg_advisory_xact_lock(${id})`;",
		"const r = sql`select 1`; // raw-sql: health check",
		"/* raw-sql: sequence */ const n = sql`select nextval('s')`;",
		"// raw-sql: advisory lock\nawait db.execute(sql`select 1`);",
		"// raw-sql: skip locked\nawait tx.execute(q);",
		"// raw-sql: DDL\nawait ctx.db.execute(q);",
		"function f() {\n\t// raw-sql: notify\n\treturn sql`select pg_notify(${c}, ${p})`;\n}",
		"// raw-sql: exported\nexport const r = sql`select 1`;",
		"// raw-sql: default export\nexport default sql`select 1`;",
		"await db.query.users.findMany();",
		"await db.select().from(users).prepare('p').execute();",
		"const t = html`<p></p>`;",
		"other.execute(q);",
		"const r = sql.identifier('x');",
		{
			code: "// raw-sql: custom tag\nconst r = q`select 1`;",
			options: [{ tags: ["q"] }],
		},
		{
			code: "// raw-sql: custom executor\nawait conn.execute(q);",
			options: [{ executors: ["conn"] }],
		},
	],
	invalid: [
		{ code: "const r = sql`select 1`;", errors: missing },
		{ code: "// raw-sql:\nconst r = sql`select 1`;", errors: missing },
		{ code: "// raw-sql:   \nconst r = sql`select 1`;", errors: missing },
		{
			code: "// some other comment\nconst r = sql`select 1`;",
			errors: missing,
		},
		{ code: "await db.execute(q);", errors: missing },
		{
			code: "// raw-sql: elsewhere\nconst a = 1;\nexport const r = sql`select 1`;",
			errors: missing,
		},
		{ code: "await tx.execute(q);", errors: missing },
		{ code: "await ctx.db.execute(q);", errors: missing },
		{ code: "const r = sql.raw('select 1');", errors: missing },
		{ code: "await this.db.execute(q);", errors: missing },
		{
			code: "await db.execute(sql`select 1`);",
			errors: [{ messageId: "missingReason" }, { messageId: "missingReason" }],
		},
		{
			code: "await conn.execute(q);",
			options: [{ executors: ["conn"] }],
			errors: missing,
		},
	],
});
