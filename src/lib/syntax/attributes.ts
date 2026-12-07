/**
 * The trailing attribute block `{…}` of the document format: `#id`, `key=value` with
 * bare or quoted values, and bare flags, separated by whitespace. A list value is a comma-separated
 * bare value (`assignees=anna,ben`); the schema of a field types it, not this grammar.
 *
 * The block is read in two steps. `findTrailingBlock` finds the group at the end of a text, and
 * `parseAttributes` reads its content. Both are pure. A group that does not parse is reported as
 * malformed, never guessed at.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */

/** The attributes of one block. Values keep their order; a status is read by the task line. */
export interface Attributes {
	id?: string;
	values: Record<string, string>;
	flags: string[];
}

/** The outcome of reading one group. */
export type AttributeResult =
	| { readonly ok: true; readonly attributes: Attributes }
	| { readonly ok: false; readonly reason: string };

/** A key: lowercase, kebab-case. */
const KEY = /^[a-z][a-z0-9-]*$/;

/** An ID: letters, digits, `_`, `.` and `-`, starting with a letter or digit. */
const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** A value that needs no quotes: no whitespace, no quotes, no braces, no equals sign. */
const BARE_VALUE = /^[^\s"{}=]+$/;

/**
 * One token of the content, read at a position: `#id`, `key=value` (bare or quoted), or a flag.
 * The sticky flag makes `exec` start exactly at `lastIndex`.
 */
const TOKEN =
	/#([^\s"{}=]+)|([a-z][a-z0-9-]*)=("(?:[^"\\\n]|\\["\\])*"|[^\s"{}=]+)|([a-z][a-z0-9-]*)/y;

/** The spaces and tabs that separate the tokens. */
const SPACE = /[ \t]/;

/** The bare word that marks an internal part, searched in a group that is malformed. */
const INTERNAL_WORD = /(^|[^A-Za-z0-9_-])internal([^A-Za-z0-9_-]|$)/;

/** Unescapes a quoted value: `\"` and `\\` are the only escapes. */
function unquote(quoted: string): string {
	return quoted.slice(1, -1).replace(/\\(["\\])/g, "$1");
}

/**
 * Reads the content of a group (the text between the braces). Fails on an unknown token, a
 * missing space between two tokens, a duplicate ID, key or flag.
 */
export function parseAttributeContent(content: string): AttributeResult {
	const attributes: Attributes = { values: {}, flags: [] };
	const seen = new Set<string>();
	let at = 0;
	while (true) {
		while (at < content.length && SPACE.test(content.charAt(at))) {
			at += 1;
		}
		if (at === content.length) {
			return { ok: true, attributes };
		}
		TOKEN.lastIndex = at;
		const match = TOKEN.exec(content);
		if (match === null) {
			return { ok: false, reason: "an unknown token" };
		}
		const [text, id, key, value, flag] = match;
		at += text.length;
		if (at < content.length && !SPACE.test(content.charAt(at))) {
			return { ok: false, reason: "tokens need a space between them" };
		}
		if (id !== undefined) {
			if (!ID.test(id)) {
				return { ok: false, reason: "an invalid ID" };
			}
			if (attributes.id !== undefined) {
				return { ok: false, reason: "a second ID" };
			}
			attributes.id = id;
		} else if (key !== undefined && value !== undefined) {
			if (seen.has(key)) {
				return { ok: false, reason: `the key ${key} twice` };
			}
			seen.add(key);
			attributes.values[key] = value.startsWith('"') ? unquote(value) : value;
		} else if (flag !== undefined) {
			if (seen.has(flag)) {
				return { ok: false, reason: `the flag ${flag} twice` };
			}
			seen.add(flag);
			attributes.flags.push(flag);
		}
	}
}

/**
 * Reads a whole group, `{…}`, given with its braces. A group that is not closed, or whose
 * content does not parse, is not ok.
 */
export function parseAttributes(group: string): AttributeResult {
	if (!group.startsWith("{") || !group.endsWith("}") || group.length < 2) {
		return { ok: false, reason: "not a closed group" };
	}
	if (group.includes("\n")) {
		return { ok: false, reason: "the group spans lines" };
	}
	return parseAttributeContent(group.slice(1, -1));
}

/**
 * Finds the attribute group that ends a text: the leftmost `{` whose group parses and reaches the
 * end of the text. A group whose quoted value contains a brace is therefore read whole. When
 * no group parses, the result is the last `{` that starts a group reaching the end (malformed),
 * or `undefined` when the text does not end with a closed group.
 */
export function findTrailingBlock(
	text: string,
): { start: number; group: string; malformed: boolean } | undefined {
	const opens = [...text.matchAll(/\{/g)].map((m) => m.index);
	for (const start of opens) {
		const group = text.slice(start);
		if (parseAttributes(group).ok) {
			return { start, group, malformed: false };
		}
	}
	const last = opens.at(-1);
	if (last === undefined || !text.endsWith("}")) {
		return undefined;
	}
	return { start: last, group: text.slice(last), malformed: true };
}

/** Whether a malformed group holds the bare word `internal` (fail closed). */
export function mentionsInternal(group: string): boolean {
	return INTERNAL_WORD.test(group);
}

/** A value, quoted when it needs quotes, with `"` and `\` escaped. */
export function formatValue(value: string): string {
	if (BARE_VALUE.test(value)) {
		return value;
	}
	return `"${value.replace(/["\\]/g, "\\$&")}"`;
}

/**
 * The canonical group of some attributes: the ID, the key-value pairs and the flags, in that
 * order, single-spaced. Empty attributes have no group (`""`).
 */
export function formatAttributes(attributes: Attributes): string {
	const parts: string[] = [];
	if (attributes.id !== undefined) {
		parts.push(`#${attributes.id}`);
	}
	for (const [key, value] of Object.entries(attributes.values)) {
		parts.push(`${key}=${formatValue(value)}`);
	}
	parts.push(...attributes.flags);
	return parts.length === 0 ? "" : `{${parts.join(" ")}}`;
}

/** Whether a key may be written in an attribute block. */
export function isAttributeKey(key: string): boolean {
	return KEY.test(key);
}
