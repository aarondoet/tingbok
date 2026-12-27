/*
 * The core rules about motions: the majority placeholder `M`, unknown categories, and the names of
 * proposers and voters against the people registry and the attendees. They run on each `motion` block when
 * the plugin that owns the block has given its data, whichever plugin that is. Pure and isomorphic.
 */
import {
	attendanceOf,
	attendeesOf,
	type LintData,
	matchPerson,
	type MotionLintData,
} from "@tingbok/plugin-sdk";
import type { Report } from "./item-rules.ts";
import type { Registration, SyntaxRegistry } from "./registry.ts";

/** The `lang` of the block whose fields these rules read; `decision` is its alias. */
const MOTION = "motion";

const PLACEHOLDER = "M";

type Data = Readonly<Record<string, unknown>>;

const textOf = (value: unknown): string | undefined =>
	typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

const namesOf = (value: unknown): string[] =>
	Array.isArray(value) ? value.filter((name) => typeof name === "string") : [];

const isObject = (value: unknown): boolean =>
	typeof value === "object" && value !== null;

/** The motion data a plugin gave; undefined when it gave none, or something else. */
function motionDataFrom(
	pluginId: string,
	data: LintData | undefined,
): MotionLintData | undefined {
	const given = data?.[pluginId] as MotionLintData | undefined;
	return isObject(given) &&
		Array.isArray(given!.categories) &&
		isObject(given!.type) &&
		isObject(given!.available) &&
		isObject(given!.inheritedCategories)
		? given
		: undefined;
}

/** The data of the plugin that owns the `motion` block, when it is enabled and gave some. */
export function motionDataOf(
	registry: Pick<SyntaxRegistry, "blockFor">,
	data: LintData | undefined,
): MotionLintData | undefined {
	const owner = registry.blockFor(MOTION);
	return owner && motionDataFrom(owner.pluginId, data);
}

/** Where `M` stands in the votes: nowhere, first in the compact form, or anywhere else. */
function placeholderOf(votes: unknown): "none" | "first" | "misplaced" {
	if (typeof votes === "string") {
		const [yes, ...rest] = votes.split("/");
		if (rest.includes(PLACEHOLDER)) return "misplaced";
		return yes === PLACEHOLDER ? "first" : "none";
	}
	const named = Object.values((votes ?? {}) as Data).flat();
	return named.includes(PLACEHOLDER) ? "misplaced" : "none";
}

/** The category that applies to a motion: its own, one it inherits, or the meeting type's default. */
function categoryOf(data: Data, motions: MotionLintData): string | undefined {
	const id = textOf(data.id);
	return (
		textOf(data.category) ??
		(id === undefined ? undefined : motions.inheritedCategories[id]) ??
		motions.type.defaultCategory
	);
}

function checkPlaceholder(
	data: Data,
	motions: MotionLintData,
	report: (ruleId: string) => void,
): void {
	const placed = placeholderOf(data.votes);
	if (placed === "none") return;
	const key = categoryOf(data, motions);
	const category = motions.categories.find((entry) => entry.key === key);
	if (
		placed === "misplaced" ||
		data.status === "declined" ||
		category === undefined ||
		!category.majorityPlaceholder ||
		!motions.type.majorityPlaceholder
	) {
		report("core/majority-placeholder-not-allowed");
	} else if (
		(category.present && !motions.available.present) ||
		(category.members && !motions.available.members)
	) {
		report("core/majority-not-evaluable");
	}
}

function checkVoters(
	data: Data,
	motions: MotionLintData,
	frontMatter: Data,
	report: (ruleId: string, inputs?: Record<string, unknown>) => void,
): void {
	const attendees = attendeesOf(frontMatter.attendees);
	const votes = (data.votes ?? {}) as Data;
	if (attendees.length > 0 && typeof votes === "object") {
		const voters = Object.values(votes).flatMap(namesOf);
		for (const name of new Set(voters)) {
			const found = attendanceOf(attendees, motions.people, name);
			if (found.guest) report("core/guest-vote");
			else if (!found.attending) {
				report("core/vote-unknown-name", { field: "votes", value: name });
			}
		}
	}
	const people = motions.people;
	if (people === undefined) return;
	for (const name of namesOf(data.proposers)) {
		const person = matchPerson(people, name);
		if (person === undefined) {
			report("core/unknown-proposer", { field: "proposers", value: name });
			continue;
		}
		if (person.archived === true) report("core/archived-reference");
		if (
			attendees.length > 0 &&
			!attendanceOf(attendees, people, name).attending
		) {
			report("core/proposer-absent");
		}
	}
}

/** The motion rules on one block of a registered type. */
export function checkMotion(
	node: Parameters<Report>[1],
	registration: Registration,
	lintData: LintData | undefined,
	frontMatter: Data,
	report: Report,
): void {
	if (registration.contribution.lang !== MOTION) return;
	const motions = motionDataFrom(registration.pluginId, lintData);
	if (motions === undefined) return;
	const front = node.frontMatter as { error?: string; data?: Data };
	if (front.error !== undefined) return;
	const data = front.data as Data;
	const at = (ruleId: string, inputs?: Record<string, unknown>) =>
		report(ruleId, node, inputs);
	checkPlaceholder(data, motions, at);
	const category = textOf(data.category);
	const applies = category ?? categoryOf(data, motions);
	if (
		applies !== undefined &&
		!motions.categories.some((entry) => entry.key === applies)
	) {
		at("core/unknown-category", { field: "category", value: applies });
	}
	checkVoters(data, motions, frontMatter, at);
}
