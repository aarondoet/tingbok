/**
 * The trailing attribute block `{…}` of the document format: `#id`, `key=value` with bare or quoted
 * values, and bare flags, separated by whitespace. A list value is a comma-separated bare value
 * (`assignees=anna,ben`); the schema of a field types it, not this grammar.
 *
 * Values take no escapes. A bare value holds letters, digits and `,:+%#-/` (the `/` makes rule IDs
 * such as `core/image-alt` writable bare). A quoted value may also
 * hold spaces and punctuation such as `.!?'()/`, so a title can be plain text. Markdown would read
 * escapes, emphasis, entities, links and autolinks in the text before this grammar sees it, so a
 * quoted value never holds a quote, a brace, a backslash, `&`, `<`, `>`, `*`, `_`, a backtick, brackets,
 * `~`, `|`, `@` or a line break: such a value cannot be written as an attribute.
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

/** An ID: letters, digits and `-`, starting with a letter or digit. */
const ID = /^[\p{L}\p{N}][\p{L}\p{N}-]*$/u;

/**
 * The characters of a quoted value: anything that Markdown leaves as plain text in a line. A quote,
 * a brace, a backslash and the Markdown markers are excluded (see the header).
 */
const QUOTED_TEXT = /^[^"{}\\&<>*_`[\]~|@\r\n]*$/u;

/** A bare value: a non-empty value without spaces. */
const BARE_VALUE = /^[\p{L}\p{N},:+%#/-]+$/u;

/**
 * One token of the content, read at a position: `#id`, `key=value` (bare or quoted), or a flag.
 * The sticky flag makes `exec` start exactly at `lastIndex`. An ID token is read loosely and
 * checked against `ID` afterwards, so that `#a#b` is one invalid ID rather than two tokens.
 */
const TOKEN =
	/#([^\s"{}=]+)|([a-z][a-z0-9-]*)=("[^"{}\\&<>*_`[\]~|@\r\n]*"|[\p{L}\p{N},:+%#/-]+)|([a-z][a-z0-9-]*)/uy;

/** The spaces and tabs that separate the tokens. */
const SPACE = /[ \t]/;

/** The bare word that marks an internal part, searched in a group that is malformed. */
const INTERNAL_WORD = /(^|[^A-Za-z0-9_-])internal([^A-Za-z0-9_-]|$)/;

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
		} else if (key !== undefined) {
			if (seen.has(key)) {
				return { ok: false, reason: `the key ${key} twice` };
			}
			seen.add(key);
			const raw = value as string;
			attributes.values[key] = raw.startsWith('"') ? raw.slice(1, -1) : raw;
		} else {
			const name = flag as string;
			if (seen.has(name)) {
				return { ok: false, reason: `the flag ${name} twice` };
			}
			seen.add(name);
			attributes.flags.push(name);
		}
	}
}

/**
 * Reads a whole group, `{…}`, given with its braces. A group that is not closed, or whose
 * content does not parse, is not ok.
 */
export function parseAttributes(group: string): AttributeResult {
	if (!group.startsWith("{") || !group.endsWith("}")) {
		return { ok: false, reason: "not a closed group" };
	}
	if (group.includes("\n")) {
		return { ok: false, reason: "the group spans lines" };
	}
	return parseAttributeContent(group.slice(1, -1));
}

/** The group at the end of a text: a closed one with its attributes, or a malformed one. */
export type TrailingBlock =
	| { start: number; group: string; malformed: false; attributes: Attributes }
	| { start: number; group: string; malformed: true };

/**
 * Finds the attribute group that ends a text: the leftmost `{` whose group parses and reaches the
 * end of the text. A group whose quoted value contains a brace is therefore read whole. When
 * no group parses, the result is the last `{` that starts a group reaching the end (malformed):
 * a closed group, or an unclosed one that mentions internal. Otherwise there is none.
 */
export function findTrailingBlock(text: string): TrailingBlock | undefined {
	const opens = [...text.matchAll(/\{/g)].map((m) => m.index);
	for (const start of opens) {
		const group = text.slice(start);
		const parsed = parseAttributes(group);
		if (parsed.ok) {
			return { start, group, malformed: false, attributes: parsed.attributes };
		}
	}
	const last = opens.at(-1);
	if (last === undefined) {
		return undefined;
	}
	const tail = text.slice(last);
	// An unclosed group is malformed only when it mentions internal: fail closed, but no warning for a stray brace.
	if (!text.endsWith("}") && !mentionsInternal(tail)) {
		return undefined;
	}
	return { start: last, group: tail, malformed: true };
}

/** Whether a malformed group holds the bare word `internal` (fail closed). */
export function mentionsInternal(group: string): boolean {
	return INTERNAL_WORD.test(group);
}

/** Whether a value can be written as an attribute: only the characters the grammar reads. */
export function isWritableValue(value: string): boolean {
	return QUOTED_TEXT.test(value);
}

/** A value, bare when it can be and quoted otherwise. The caller checks `isWritableValue` first. */
export function formatValue(value: string): string {
	return BARE_VALUE.test(value) ? value : `"${value}"`;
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
