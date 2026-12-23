/*
 * The lint rules of the attendance list, both hints (info). `builtin:attendance/same-name-guest`: a
 * guest entry without an id whose name equals a person of the people directory gets the hint "a person
 * named … exists: same person?". A guest is never merged with a person silently, so the hint only asks.
 * Archived people do not count, because a new guest cannot be one of them. `builtin:attendance/
 * archived-person`: an entry that names an archived person by handle gets the hint "… is archived"; the
 * entry still counts in the history. Both are pure: the directory comes with the rule context.
 *
 * The proxy rules: `builtin:attendance/proxy-limit` (error) when an entry holds more proxies than the
 * meeting type's `maxProxies`; `builtin:attendance/proxy-twice` (warn) when a person is represented more
 * than once, and `builtin:attendance/proxy-present` (warn) when a represented person is listed as present.
 * A person counts once either way.
 */
import type {
	PluginDiagnostic,
	RuleContext,
	SyntaxRoot,
} from "@tingbok/plugin-sdk";
import { attendeesOf } from "./list.ts";

export const SAME_NAME_GUEST_RULE = "builtin:attendance/same-name-guest";
export const SAME_NAME_GUEST_MESSAGE =
	"plugin_builtin_attendance_same_name_guest";
export const ARCHIVED_PERSON_RULE = "builtin:attendance/archived-person";
export const ARCHIVED_PERSON_MESSAGE =
	"plugin_builtin_attendance_archived_person";

/** The position of a node, as the parser gives it: lines and UTF-16 offsets into the text. */
type Position = {
	start: { line: number; offset?: number };
	end: { line: number; offset?: number };
};

/** Where a diagnostic on the front matter is anchored. */
type Anchor = NonNullable<PluginDiagnostic["anchor"]>;

/** A name as the directory and the entries compare it: trimmed, without case. */
function keyOf(name: string): string {
	return name.trim().toLowerCase();
}

/**
 * The anchor of the leading front matter; undefined when the protocol has none, or the parser gave no
 * offsets to anchor to.
 */
function frontMatterAnchor(tree: SyntaxRoot): Anchor | undefined {
	const first = tree.children[0] as
		{ type?: string; position?: Position } | undefined;
	const position = first?.position;
	if (
		first?.type !== "yaml" ||
		position?.start.offset === undefined ||
		position.end.offset === undefined
	) {
		return undefined;
	}
	return {
		startLine: position.start.line,
		endLine: position.end.line,
		offsets: { start: position.start.offset, end: position.end.offset },
	};
}

/** The name of a guest entry that has no id yet; undefined for every other entry. */
function unidentifiedGuestOf(raw: unknown): string | undefined {
	if (typeof raw !== "object" || raw === null) return undefined;
	const entry = raw as { guest?: unknown; id?: unknown };
	if (typeof entry.guest !== "string" || entry.id !== undefined)
		return undefined;
	return entry.guest.trim();
}

/** The handle an entry names: a handle shorthand or a `person` entry; undefined for a guest or an id. */
function handleOf(raw: unknown): string | undefined {
	if (typeof raw === "string") return raw.trim();
	if (typeof raw !== "object" || raw === null) return undefined;
	const person = (raw as { person?: unknown }).person;
	return typeof person === "string" ? person.trim() : undefined;
}

/** The hints of one protocol: one per name, anchored to the front matter that holds the list. */
export function sameNameGuest(
	tree: SyntaxRoot,
	ctx: RuleContext,
): PluginDiagnostic[] {
	const anchor = frontMatterAnchor(tree);
	if (anchor === undefined) return [];
	const people = new Set(
		ctx.directory
			.filter((person) => person.archived !== true)
			.map((person) => keyOf(person.name)),
	);
	const hinted = new Map<string, string>();
	for (const raw of attendeesOf(tree)) {
		const name = unidentifiedGuestOf(raw);
		if (name !== undefined && people.has(keyOf(name))) {
			hinted.set(keyOf(name), name);
		}
	}
	return [...hinted.values()].map((name) => ({
		ruleId: SAME_NAME_GUEST_RULE,
		anchor,
		message: { key: SAME_NAME_GUEST_MESSAGE, inputs: { name } },
	}));
}

/** The hints of one protocol: one per archived handle the list names, anchored to the front matter. */
export function archivedPerson(
	tree: SyntaxRoot,
	ctx: RuleContext,
): PluginDiagnostic[] {
	const anchor = frontMatterAnchor(tree);
	if (anchor === undefined) return [];
	const archived = new Set(
		ctx.directory
			.filter((person) => person.archived === true)
			.map((person) => keyOf(person.name)),
	);
	const hinted = new Map<string, string>();
	for (const raw of attendeesOf(tree)) {
		const handle = handleOf(raw);
		if (handle !== undefined && archived.has(keyOf(handle))) {
			hinted.set(keyOf(handle), handle);
		}
	}
	return [...hinted.values()].map((name) => ({
		ruleId: ARCHIVED_PERSON_RULE,
		anchor,
		message: { key: ARCHIVED_PERSON_MESSAGE, inputs: { name } },
	}));
}

export const PROXY_LIMIT_RULE = "builtin:attendance/proxy-limit";
export const PROXY_LIMIT_MESSAGE = "plugin_builtin_attendance_proxy_limit";
export const PROXY_TWICE_RULE = "builtin:attendance/proxy-twice";
export const PROXY_TWICE_MESSAGE = "plugin_builtin_attendance_proxy_twice";
export const PROXY_PRESENT_RULE = "builtin:attendance/proxy-present";
export const PROXY_PRESENT_MESSAGE = "plugin_builtin_attendance_proxy_present";

/** The name an entry is written with: a handle, a person, or a guest's id or name. */
function writtenOf(raw: unknown): string | undefined {
	const handle = handleOf(raw);
	if (handle !== undefined) return handle;
	if (typeof raw !== "object" || raw === null) return undefined;
	const entry = raw as { guest?: unknown; id?: unknown };
	if (typeof entry.id === "string") return entry.id.trim();
	return typeof entry.guest === "string" ? entry.guest.trim() : undefined;
}

/** The names an entry holds proxies for, as written. */
function proxiesOf(raw: unknown): string[] {
	if (typeof raw !== "object" || raw === null) return [];
	const list = (raw as { proxyFor?: unknown }).proxyFor;
	return Array.isArray(list)
		? list.filter((name): name is string => typeof name === "string")
		: [];
}

/** The meeting type's limit of proxies per holder; undefined while it sets none. */
function maxProxiesOf(ctx: RuleContext): number | undefined {
	const settings = ctx.settings as
		{ meetingType?: { maxProxies?: unknown } } | undefined;
	const max = settings?.meetingType?.maxProxies;
	return typeof max === "number" ? max : undefined;
}

/** An entry holds more proxies than the meeting type allows (error, anchored to the front matter). */
export function proxyLimit(
	tree: SyntaxRoot,
	ctx: RuleContext,
): PluginDiagnostic[] {
	const anchor = frontMatterAnchor(tree);
	const max = maxProxiesOf(ctx);
	if (anchor === undefined || max === undefined) return [];
	return attendeesOf(tree).flatMap((raw): PluginDiagnostic[] => {
		const count = new Set(proxiesOf(raw).map(keyOf)).size;
		const name = writtenOf(raw);
		return count <= max || name === undefined
			? []
			: [
					{
						ruleId: PROXY_LIMIT_RULE,
						anchor,
						message: {
							key: PROXY_LIMIT_MESSAGE,
							inputs: { name, count, max },
						},
					},
				];
	});
}

/**
 * A person is represented more than once (by two entries, or twice in one list), or is represented and
 * listed as present: either way they count once. Names are compared as written, without case.
 */
export function proxyTwice(tree: SyntaxRoot): PluginDiagnostic[] {
	return proxyNames(tree, "twice");
}

export function proxyPresent(tree: SyntaxRoot): PluginDiagnostic[] {
	return proxyNames(tree, "present");
}

function proxyNames(
	tree: SyntaxRoot,
	which: "twice" | "present",
): PluginDiagnostic[] {
	const anchor = frontMatterAnchor(tree);
	if (anchor === undefined) return [];
	const list = attendeesOf(tree);
	const present = new Set(
		list.flatMap((raw) => {
			const name = writtenOf(raw);
			return name === undefined ? [] : [keyOf(name)];
		}),
	);
	const seen = new Set<string>();
	const hinted = new Map<string, string>();
	for (const raw of list) {
		for (const name of proxiesOf(raw)) {
			const key = keyOf(name);
			if (which === "present" ? present.has(key) : seen.has(key)) {
				hinted.set(key, name);
			}
			seen.add(key);
		}
	}
	return [...hinted.values()].map((name) => ({
		ruleId: which === "present" ? PROXY_PRESENT_RULE : PROXY_TWICE_RULE,
		anchor,
		message: {
			key: which === "present" ? PROXY_PRESENT_MESSAGE : PROXY_TWICE_MESSAGE,
			inputs: { name },
		},
	}));
}
