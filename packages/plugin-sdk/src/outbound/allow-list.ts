/*
 * The schema of an outgoing allow-list (ADR 0067), for a plugin's environment variable that names the hosts
 * its requests may reach (`ctx.http`). The value is read and checked at startup, and the parsed policy is the
 * variable's value.
 */
import * as v from "valibot";
import { readOutboundPolicy } from "./policy.ts";

/** Marks an allow-list schema. A symbol from the global registry, so the mark holds across copies of the SDK. */
const OUTBOUND = Symbol.for("tingbok.plugin-sdk.outbound-allow-list");

/**
 * An allow-list a plugin declares as an environment variable: unset or empty allows nothing, `*` every private
 * address, or a comma-separated list of hosts (`host[:port]`, `http://host`, `*.example.com`, `http://*`). The
 * variable's value is the parsed policy. A plugin declares at most one; its `ctx.http` applies that one.
 */
export const outboundAllowList = markOutbound(
	v.pipe(
		v.optional(v.string()),
		v.transform((value) => value?.trim() || undefined),
		v.rawCheck(({ dataset, addIssue }) => {
			if (!dataset.typed || dataset.value === undefined) return;
			for (const problem of readOutboundPolicy(dataset.value).problems) {
				addIssue({ message: problem });
			}
		}),
		v.transform((value) => readOutboundPolicy(value).policy),
	),
);

/** Whether a schema is the outbound allow-list schema. */
export function isOutboundAllowList(schema: unknown): boolean {
	return (
		typeof schema === "object" &&
		schema !== null &&
		(schema as Record<symbol, unknown>)[OUTBOUND] === true
	);
}

function markOutbound<S extends object>(schema: S): S {
	Object.defineProperty(schema, OUTBOUND, { value: true });
	return schema;
}
