/*
 * The public-API snapshot of a plugin: what a plugin exposes to others, as plain JSON,
 * and the rule that relates two snapshots to the version. Pure: it reads no files and runs no code.
 * `api-generate.ts` builds a snapshot from a plugin; the `plugin-versions` check compares it with
 * the snapshot of the base commit.
 *
 * A snapshot is flattened into leaves (a dotted path and its JSON value). A leaf that disappears or
 * changes is a removal or a change and needs a major bump; a new leaf is an addition and needs a
 * minor bump. A fix changes no leaf, so it needs a patch bump, which the check does not require.
 */
import * as v from "valibot";
import { bumpVersion, compareVersions } from "../plugin/version.ts";

/** A JSON value. */
export type Json =
	null | boolean | number | string | Json[] | { [key: string]: Json };

/** A plugin's snapshot: its id, its version and the public API it describes. */
export type ApiSnapshot = {
	id: string;
	version: string;
	api: Record<string, Json>;
};

export type Bump = "major" | "minor" | "none";

export type ApiChange = {
	path: string;
	kind: "added" | "removed" | "changed";
};

/** Members of a valibot schema that describe its shape (the nested schemas or their entries). */
const SCHEMA_PARTS = ["entries", "wrapped", "item", "options"] as const;

function isMessageReference(value: object): value is { key: string } {
	return typeof (value as { key?: unknown }).key === "string";
}

function isSchema(value: object): value is v.GenericSchema {
	return (value as { kind?: unknown }).kind === "schema";
}

/**
 * The JSON form of a manifest value. Functions are recorded as `"function"`, a message reference as
 * `{ message: key }`, a valibot schema as its type and its nested parts, and `undefined` is dropped.
 * Keys are sorted, so the same value always gives the same text. A value that contains itself is
 * recorded as `"cycle"`.
 */
export function serialize(
	value: unknown,
	seen: WeakSet<object> = new WeakSet(),
): Json | undefined {
	if (value === undefined) return undefined;
	if (value === null) return null;
	if (typeof value === "function") {
		return isMessageReference(value) ? { message: value.key } : "function";
	}
	if (typeof value !== "object") {
		if (typeof value === "number" || typeof value === "boolean") return value;
		if (typeof value === "string") return value;
		return String(value);
	}
	if (seen.has(value)) return "cycle";
	seen.add(value);
	try {
		if (Array.isArray(value)) {
			return value.map((item) => serialize(item, seen) ?? null);
		}
		if (isSchema(value)) return serializeSchema(value, seen);
		const out: { [key: string]: Json } = {};
		for (const key of Object.keys(value).sort()) {
			const member = serialize((value as Record<string, unknown>)[key], seen);
			if (member !== undefined) out[key] = member;
		}
		return out;
	} finally {
		seen.delete(value);
	}
}

function serializeSchema(schema: v.GenericSchema, seen: WeakSet<object>): Json {
	const out: { [key: string]: Json } = { schema: schema.type };
	for (const part of SCHEMA_PARTS) {
		const member = serialize(
			(schema as unknown as Record<string, unknown>)[part],
			seen,
		);
		if (member !== undefined) out[part] = member;
	}
	return out;
}

/** Flattens a JSON value into leaves: a dotted path (`[i]` for array items) and its JSON text. */
export function leaves(value: Json): Map<string, string> {
	const out = new Map<string, string>();
	const walk = (node: Json, path: string): void => {
		if (Array.isArray(node)) {
			node.forEach((item, index) => walk(item, `${path}[${index}]`));
		} else if (node !== null && typeof node === "object") {
			for (const key of Object.keys(node)) {
				walk(node[key] as Json, path === "" ? key : `${path}.${key}`);
			}
		} else {
			out.set(path, JSON.stringify(node));
		}
	};
	walk(value, "");
	return out;
}

/** The leaves that differ between a base API and a head API. */
export function apiChanges(
	base: Record<string, Json>,
	head: Record<string, Json>,
): ApiChange[] {
	const before = leaves(base);
	const after = leaves(head);
	const changes: ApiChange[] = [];
	for (const [path, value] of before) {
		if (!after.has(path)) changes.push({ path, kind: "removed" });
		else if (after.get(path) !== value) changes.push({ path, kind: "changed" });
	}
	for (const path of after.keys()) {
		if (!before.has(path)) changes.push({ path, kind: "added" });
	}
	return changes;
}

/** The bump the changes need: a removal or change is major, an addition minor, nothing none. */
export function requiredBump(changes: readonly ApiChange[]): Bump {
	if (changes.some((change) => change.kind !== "added")) return "major";
	return changes.length > 0 ? "minor" : "none";
}

/**
 * The lowest version that satisfies a bump. Before 1.0 every update may break, so any change to a 0.x
 * plugin takes a minor bump (0.2.0 to 0.3.0), as the owner decided for the plugin versions (decisions log, 2026-12-15).
 */
function minimumVersion(base: string, required: Bump): string {
	if (required === "none") return base;
	if (base.startsWith("0.")) return bumpVersion(base, "minor");
	return bumpVersion(base, required);
}

export type VersionCheck = {
	ok: boolean;
	required: Bump;
	changes: ApiChange[];
	/** Why the check failed, or what it accepted; one line. */
	message: string;
};

function describeChanges(changes: readonly ApiChange[]): string {
	if (changes.length === 1) return `${changes[0]!.path} ${changes[0]!.kind}`;
	const listed = changes
		.slice(0, 5)
		.map((change) => `${change.path} ${change.kind}`)
		.join(", ");
	const more = changes.length - 5;
	return `${changes.length} changes: ${listed}${more > 0 ? `, and ${more} more` : ""}`;
}

/**
 * The version rule: `head` must be at least the base version bumped by what the API change needs. An
 * unchanged API needs no bump, but the version must not go down. A plugin without a base snapshot is
 * new and accepted with any version.
 */
export function checkApiVersion(
	base: ApiSnapshot | undefined,
	head: ApiSnapshot,
): VersionCheck {
	if (base === undefined) {
		return {
			ok: true,
			required: "none",
			changes: [],
			message: `${head.id}: new plugin, version ${head.version}`,
		};
	}
	const changes = apiChanges(base.api, head.api);
	const required = requiredBump(changes);
	const minimum = minimumVersion(base.version, required);
	if (compareVersions(head.version, minimum) >= 0) {
		return {
			ok: true,
			required,
			changes,
			message: `${head.id}: version ${head.version}`,
		};
	}
	const reason =
		required === "none"
			? `version ${head.version} is lower than ${base.version}`
			: `the public API changed (${describeChanges(changes)}) and needs at least ${minimum}; found ${head.version}`;
	return { ok: false, required, changes, message: `${head.id}: ${reason}` };
}

function sortKeys(value: Json): Json {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (value !== null && typeof value === "object") {
		return Object.fromEntries(
			Object.keys(value)
				.sort()
				.map((key) => [key, sortKeys(value[key] as Json)]),
		);
	}
	return value;
}

/** The snapshot file's text: sorted keys, tabs and a final newline, so the file diffs cleanly. */
export function formatSnapshot(snapshot: ApiSnapshot): string {
	return `${JSON.stringify(sortKeys({ id: snapshot.id, version: snapshot.version, api: snapshot.api }), null, "\t")}\n`;
}

/** Reads a snapshot file's text; throws when it is not a snapshot. */
export function parseSnapshot(text: string): ApiSnapshot {
	const json: unknown = JSON.parse(text);
	if (
		typeof json !== "object" ||
		json === null ||
		Array.isArray(json) ||
		typeof (json as { id?: unknown }).id !== "string" ||
		typeof (json as { version?: unknown }).version !== "string" ||
		typeof (json as { api?: unknown }).api !== "object" ||
		(json as { api?: unknown }).api === null
	) {
		throw new Error("the file is not a plugin API snapshot");
	}
	const { id, version, api } = json as ApiSnapshot;
	return { id, version, api };
}
