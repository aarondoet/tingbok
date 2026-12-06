import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";
import rule from "../../../eslint/rules/no-bus-transport.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({
	languageOptions: {
		parser: tseslint.parser,
		ecmaVersion: "latest",
		sourceType: "module",
	},
});

const sql = [{ messageId: "sql" }];
const listen = [{ messageId: "listen" }];

ruleTester.run("no-bus-transport", rule, {
	valid: [
		"const q = sql`select 1`;",
		"const q = sql`select pg_notification_queue_usage()`;",
		'const text = "We listen to feedback";',
		'const text = "Notify the chair";',
		'const text = "Listen to the recording";',
		'const text = "Please listen";',
		"const n = 42;",
		"const q = sql`select ${listener}`;",
		"server.close();",
		"const listen = () => {}; listen();",
	],
	invalid: [
		{ code: "const q = sql`select pg_notify(${c}, ${p})`;", errors: sql },
		{ code: 'await db.execute("SELECT pg_notify($1, $2)");', errors: sql },
		{ code: "const q = sql`LISTEN ${name}`;", errors: sql },
		{ code: "const q = sql`  unlisten ${name}`;", errors: sql },
		{ code: 'const q = "LISTEN tingbok";', errors: sql },
		{ code: "await client.listen('chan', handler);", errors: listen },
		{ code: "server.listen(0, '127.0.0.1');", errors: listen },
	],
});
