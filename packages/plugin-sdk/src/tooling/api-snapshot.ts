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
import ts from "typescript";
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
	/**
	 * The paths of `api` marked `@deprecated` in this version. A member that is removed or changed
	 * without being listed in the previous snapshot is reported as a warning, not a failure. Absent when
	 * nothing is deprecated.
	 */
	deprecated?: string[];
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

/**
 * A printed type with the members of each union in alphabetical order. The compiler prints them in the order
 * in which it first met them anywhere in the program, so the same type can be printed in several ways.
 */
export function canonicalType(text: string): string {
	const prefix = "type T = ";
	const source = ts.createSourceFile(
		"type.ts",
		prefix + text,
		ts.ScriptTarget.Latest,
		true,
	);
	const render = (node: ts.Node): string => {
		if (ts.isUnionTypeNode(node)) {
			return node.types.map(render).sort().join(" | ");
		}
		let out = "";
		let at = node.getStart(source);
		ts.forEachChild(node, (child) => {
			out += source.text.slice(at, child.getStart(source)) + render(child);
			at = child.end;
		});
		return out + source.text.slice(at, node.end);
	};
	return render(source).slice(prefix.length);
}

/** An API whose exports have their types written in one way, for a comparison. */
export function canonicalApi(api: Record<string, Json>): Record<string, Json> {
	const typed = (value: Json): Json => {
		if (Array.isArray(value)) return value.map(typed);
		return value !== null && typeof value === "object"
			? Object.fromEntries(
					Object.entries(value).map(([key, member]) => [key, typed(member)]),
				)
			: canonicalType(String(value));
	};
	return "exports" in api ? { ...api, exports: typed(api.exports!) } : api;
}

/** Whether a snapshot file's text says the same as a snapshot. */
export function isCurrentSnapshot(
	text: string | undefined,
	snapshot: ApiSnapshot,
): boolean {
	if (text === undefined) return false;
	if (text === formatSnapshot(snapshot)) return true;
	const canonical = (one: ApiSnapshot) =>
		formatSnapshot({ ...one, api: canonicalApi(one.api) });
	try {
		return canonical(parseSnapshot(text)) === canonical(snapshot);
	} catch {
		return false;
	}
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
	/**
	 * Notices that do not fail the check: a removal or change of a member the previous release (1.0.0 or
	 * later) did not mark as deprecated. One line each.
	 */
	warnings: string[];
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
			warnings: [],
			message: `${head.id}: new plugin, version ${head.version}`,
		};
	}
	const changes = apiChanges(canonicalApi(base.api), canonicalApi(head.api));
	const required = requiredBump(changes);
	const minimum = minimumVersion(base.version, required);
	const warnings = undeprecatedChanges(base, changes);
	if (compareVersions(head.version, minimum) >= 0) {
		return {
			ok: true,
			required,
			changes,
			warnings,
			message: `${head.id}: version ${head.version}`,
		};
	}
	const reason =
		required === "none"
			? `version ${head.version} is lower than ${base.version}`
			: `the public API changed (${describeChanges(changes)}) and needs at least ${minimum}; found ${head.version}`;
	return {
		ok: false,
		required,
		changes,
		warnings,
		message: `${head.id}: ${reason}`,
	};
}

/** Whether `path` is `prefix` or a member of it (`prefix.x`, `prefix[0]`). */
function isWithin(path: string, prefix: string): boolean {
	return (
		path === prefix ||
		path.startsWith(`${prefix}.`) ||
		path.startsWith(`${prefix}[`)
	);
}

/**
 * The removals and changes of a 1.0.0 or later plugin that its previous snapshot did not mark as
 * deprecated. Before 1.0 nothing is warned about: 0.x may break at any time. Warnings never fail the check.
 */
function undeprecatedChanges(
	base: ApiSnapshot,
	changes: readonly ApiChange[],
): string[] {
	if (base.version.startsWith("0.")) return [];
	const deprecated = base.deprecated ?? [];
	return changes
		.filter(
			(change) =>
				change.kind !== "added" &&
				!deprecated.some((prefix) => isWithin(change.path, prefix)),
		)
		.map(
			(change) =>
				`${change.path} ${change.kind === "removed" ? "was removed" : "was changed"} without being deprecated in ${base.version}`,
		);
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
	const file: Record<string, Json> = {
		id: snapshot.id,
		version: snapshot.version,
		api: snapshot.api,
	};
	if (snapshot.deprecated !== undefined && snapshot.deprecated.length > 0) {
		file.deprecated = [...snapshot.deprecated].sort();
	}
	return `${JSON.stringify(sortKeys(file), null, "\t")}\n`;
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
	const { id, version, api, deprecated } = json as ApiSnapshot & {
		deprecated?: unknown;
	};
	if (
		deprecated !== undefined &&
		(!Array.isArray(deprecated) ||
			!deprecated.every((path) => typeof path === "string"))
	) {
		throw new Error("the file is not a plugin API snapshot");
	}
	return {
		id,
		version,
		api,
		...(deprecated !== undefined ? { deprecated: deprecated as string[] } : {}),
	};
}
