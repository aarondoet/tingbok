/*
 * The lint rule `builtin:attendance/same-name-guest` (info): a guest entry without an id whose name
 * equals a person of the people directory gets the hint "a person named … exists: same person?". A guest
 * is never merged with a person silently, so the hint only asks. Pure: the directory comes with the
 * rule context. Archived people do not count, because a new guest cannot be one of them.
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

/** The position of a node, as the parser gives it: lines and UTF-16 offsets into the text. */
type Position = {
	start: { line: number; offset?: number };
	end: { line: number; offset?: number };
};

/** A name as the directory and the entries compare it: trimmed, without case. */
function keyOf(name: string): string {
	return name.trim().toLowerCase();
}

/** The name of a guest entry that has no id yet; undefined for every other entry. */
function unidentifiedGuestOf(raw: unknown): string | undefined {
	if (typeof raw !== "object" || raw === null) return undefined;
	const entry = raw as { guest?: unknown; id?: unknown };
	if (typeof entry.guest !== "string" || entry.id !== undefined)
		return undefined;
	return entry.guest.trim();
}

/** The hints of one protocol: one per name, anchored to the front matter that holds the list. */
export function sameNameGuest(
	tree: SyntaxRoot,
	ctx: RuleContext,
): PluginDiagnostic[] {
	const first = tree.children[0] as
		{ type?: string; position?: Position } | undefined;
	const position = first?.position;
	if (
		first?.type !== "yaml" ||
		position?.start.offset === undefined ||
		position.end.offset === undefined
	) {
		return [];
	}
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
		anchor: {
			startLine: position.start.line,
			endLine: position.end.line,
			offsets: { start: position.start.offset!, end: position.end.offset! },
		},
		message: { key: SAME_NAME_GUEST_MESSAGE, inputs: { name } },
	}));
}
