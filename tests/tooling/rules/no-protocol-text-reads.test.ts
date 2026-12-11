import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import rule from "../../../eslint/rules/no-protocol-text-reads.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({
	languageOptions: { ecmaVersion: "latest", sourceType: "module" },
});

const x = (code: string) => ({ code, errors: [{ messageId: "protocolText" }] });

ruleTester.run("no-protocol-text-reads", rule, {
	valid: [
		"import { documentUpdate } from '#lib/server/db/schema/index.ts'",
		"import { documentAttribution } from './schema.ts'",
		"tx.query.documentUpdate.findMany({ where: { protocolId } })",
		"const name = 'protocol'",
		"const sql = `SELECT 1 FROM protocol`",
		"const status = protocol.status",
		"const x = { publishedAt: 1 }",
	],
	invalid: [
		x("import { documentState } from '#lib/server/db/schema/index.ts'"),
		x("import { documentVersion as v } from './schema.ts'"),
		x("tx.query.documentState.findFirst({ where: { protocolId } })"),
		x("db.insert(documentVersion).values({})"),
		x("row.publishedMarkdown"),
		x("row.publishedMarkdownPublic"),
		x('db.execute("SELECT markdown FROM document_version")'),
		x("db.execute(`SELECT state FROM document_state`)"),
		x("db.execute(`SELECT published_markdown FROM protocol`)"),
	],
});
