import type { Rule } from "eslint";

/**
 * SQL that sends or receives notifications: `pg_notify(...)`, and a `LISTEN`/`UNLISTEN` statement
 * (the keyword alone before an interpolation, or followed by one channel name, so that prose such
 * as "Listen to the recording" passes).
 */
const TRANSPORT_SQL =
	/\bpg_notify\b|^\s*(?:un)?listen\s*$|^\s*(?:un)?listen\s+"?[\w$]+"?\s*;?\s*$/i;

const rule: Rule.RuleModule = {
	meta: {
		type: "problem",
		docs: {
			description:
				"Ban `pg_notify`, `LISTEN`/`UNLISTEN` and the driver's `listen` outside the bus module, so the transport stays replaceable.",
		},
		schema: [],
		messages: {
			sql: "Notifications belong to the bus: use the `Bus` interface from #lib/server/bus/index.ts. `pg_notify`, `LISTEN` and `UNLISTEN` are allowed only in src/lib/server/bus/postgres.ts.",
			listen:
				"Subscribing to a driver channel belongs to the bus: use `bus.subscribe`. The driver's `listen` is allowed only in src/lib/server/bus/postgres.ts.",
		},
	},
	create(context) {
		return {
			Literal(node) {
				if (typeof node.value === "string" && TRANSPORT_SQL.test(node.value)) {
					context.report({ node, messageId: "sql" });
				}
			},
			TemplateElement(node) {
				if (TRANSPORT_SQL.test(node.value.cooked ?? node.value.raw)) {
					context.report({ node, messageId: "sql" });
				}
			},
			CallExpression(node) {
				const callee = node.callee;
				if (
					callee.type === "MemberExpression" &&
					!callee.computed &&
					callee.property.type === "Identifier" &&
					callee.property.name === "listen"
				) {
					context.report({ node, messageId: "listen" });
				}
			},
		};
	},
};

export default rule;
