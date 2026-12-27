/*
 * What the core rules about motions read (`core/majority-placeholder-not-allowed`, `core/unknown-category`,
 * `core/unknown-proposer` and the others), and how a written name finds its person. The plugin that owns the
 * `motion` block gives this as its `data` in the answer to the `lint.occurrences` point. Pure and isomorphic.
 */

/** What one vote category needs, as far as the lint is concerned. */
export interface MotionCategoryLint {
	readonly key: string;
	/** Whether the category allows the majority placeholder `M`. */
	readonly majorityPlaceholder: boolean;
	/** Whether its rule reads the number of members present, and the number of all members. */
	readonly present: boolean;
	readonly members: boolean;
	/** Whether the chair's casting vote may decide a tie. */
	readonly castingVote?: boolean;
	/** Whether its rule counts vote weights. */
	readonly weighted?: boolean;
}

/** A person of the registry, as the rules about voters and proposers need them. */
export interface MotionPersonLint {
	readonly handle?: string;
	readonly name: string;
	readonly kind: "member" | "guest" | "contact";
	readonly archived?: boolean;
	/** Whether the person is in the group the meeting type limits proposers to. */
	readonly inProposerGroup?: boolean;
}

export interface MotionLintData {
	readonly categories: readonly MotionCategoryLint[];
	/** The settings of the protocol's meeting type. */
	readonly type: {
		readonly defaultCategory?: string;
		readonly majorityPlaceholder: boolean;
		/** Whether proposers are limited to a people group. */
		readonly proposerGroup: boolean;
	};
	/** Which head counts this instance can give for the protocol. */
	readonly available: { readonly present: boolean; readonly members: boolean };
	/** The people registry; absent while no plugin provides one. */
	readonly people?: readonly MotionPersonLint[];
	/** The category that earlier occurrences gave a motion, by its ID. */
	readonly inheritedCategories: Readonly<Record<string, string>>;
	/**
	 * The motions, by ID, whose recorded vote was taken below their category's quorum, as the stored text
	 * and the attendance give it.
	 */
	readonly belowQuorum?: readonly string[];
	/**
	 * The motions, by ID, whose status a plugin refuses, as the stored text gives it: that status and the reason
	 * in the reader's language.
	 */
	readonly refused?: Readonly<
		Record<string, { readonly status: string; readonly reason: string }>
	>;
}

const key = (text: string) => text.replace(/^@/, "").toLowerCase();

/**
 * The person a written name means: the one with that handle, else the only one with that display name
 * (both case-insensitive). Undefined when nobody, or more than one person, matches.
 */
export function matchPerson<P extends { handle?: string; name: string }>(
	people: readonly P[],
	written: string,
): P | undefined {
	const wanted = key(written);
	const byHandle = people.find(
		(person) => person.handle?.toLowerCase() === wanted,
	);
	if (byHandle !== undefined) return byHandle;
	const byName = people.filter(
		(person) => person.name.toLowerCase() === wanted,
	);
	return byName.length === 1 ? byName[0] : undefined;
}

/** An entry of the `attendees` front matter: a handle or person, or a guest by display name. */
export interface Attendee {
	readonly written: string;
	readonly guest: boolean;
}

/** The entries of an `attendees` front-matter value; entries that name nobody are left out. */
export function attendeesOf(value: unknown): Attendee[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((entry: unknown): Attendee[] => {
		if (typeof entry === "string") return [{ written: entry, guest: false }];
		const fields = (entry ?? {}) as { person?: unknown; guest?: unknown };
		if (typeof fields.person === "string") {
			return [{ written: fields.person, guest: false }];
		}
		return typeof fields.guest === "string"
			? [{ written: fields.guest, guest: true }]
			: [];
	});
}

/** Whether a voter or proposer is among the attendees, and whether they count as a guest. */
export function attendanceOf(
	attendees: readonly Attendee[],
	people: readonly MotionPersonLint[] | undefined,
	written: string,
): { attending: boolean; guest: boolean } {
	const person = people && matchPerson(people, written);
	const entry = attendees.find((attendee) =>
		person === undefined
			? key(attendee.written) === key(written)
			: matchPerson(people!, attendee.written) === person ||
				key(attendee.written) === key(written),
	);
	return {
		attending: entry !== undefined,
		guest: entry?.guest === true || person?.kind === "guest",
	};
}
