import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import rule from "../../../eslint/rules/no-group-checks.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({
	languageOptions: { ecmaVersion: "latest", sourceType: "module" },
});

const x = (code: string) => ({ code, errors: [{ messageId: "groupCheck" }] });

ruleTester.run("no-group-checks", rule, {
	valid: [
		"policy.can(actor, 'core:protocol.read', type)",
		"policy.hasGroup(actor, groupName)",
		"hasGroup(actor, `${prefix}admin`)",
		"items.includes('admin')",
		"previous.has(name)",
		"groupings.has('x')",
		"user.groups.size",
		"[...groups].map((g) => g)",
		"obj['groups'].has('x')",
		"(a || b).has('x')",
	],
	invalid: [
		x("groups.includes('admin')"),
		x("user.groups.has('chair')"),
		x("locals.user.groups.has(name)"),
		x("ownerGroups.has(group)"),
		x("policy.groupsOf(actor).has('admin')"),
		x("policy.hasGroup(actor, 'admin')"),
		x("hasGroup(actor, `admin`)"),
	],
});
