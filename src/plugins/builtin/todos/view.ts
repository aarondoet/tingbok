/*
 * What one reader may see of a todo: the occurrences and references they may read, and the state those
 * occurrences add up to. Pure. Internal parts need the internal read permission of their protocol, and a todo
 * whose latest occurrence is internal is internal as a whole. A change made outside of the protocols is read by
 * those who may read the occurrence that was the latest when it was made.
 */
import {
	type MadeChange,
	stateOf,
	type TodoState,
	type WrittenValues,
} from "./model.ts";

/** What a reader may read of one protocol. */
export interface Rights {
	read: boolean;
	internal: boolean;
}

/** A place of a todo as stored, with what orders it. */
export interface Place {
	protocolId: string;
	position: number;
	access: string;
	/** The protocol's wall-clock start. */
	startsAt: string;
}

export interface StoredOccurrence extends Place, WrittenValues {}

/** A change made outside of the protocols, with the occurrence that was the latest then. */
export interface StoredChange extends MadeChange {
	protocolId: string;
	/** `public` or `internal`, as that occurrence was. */
	access: string;
}

/** The order of places: by the protocol's start, then the protocol, then the place in it. */
export function comparePlaces(a: Place, b: Place): number {
	const by = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
	return (
		by(a.startsAt, b.startsAt) ||
		by(a.protocolId, b.protocolId) ||
		a.position - b.position
	);
}

/** Whether a reader with `rights` sees a place. */
export function visible(place: Place, rights: Rights): boolean {
	return rights.read && (place.access === "public" || rights.internal);
}

/**
 * Whether a reader sees a change. It belongs to its occurrence: once internal, always internal, and internal too
 * when that part of the protocol was made internal since. Without its protocol it belongs to the latest one.
 */
function seesChange(
	change: StoredChange,
	occurrences: readonly StoredOccurrence[],
	rightsOf: (protocolId: string) => Rights,
): boolean {
	const own = occurrences.filter(
		(occurrence) => occurrence.protocolId === change.protocolId,
	);
	const at = own.length > 0 ? own : [occurrences.at(-1)!];
	const rights = rightsOf(at[0]!.protocolId);
	const internal =
		change.access !== "public" || at.some(({ access }) => access !== "public");
	return rights.read && (!internal || rights.internal);
}

/** The changes of a todo that a reader sees; `occurrences` are all of the todo, earliest first and never none. */
export const visibleChanges = <C extends StoredChange>(
	changes: readonly C[],
	occurrences: readonly StoredOccurrence[],
	rightsOf: (protocolId: string) => Rights,
): C[] => changes.filter((change) => seesChange(change, occurrences, rightsOf));

export interface TodoView<
	O extends StoredOccurrence,
	P extends Place,
	C extends StoredChange,
> {
	state: TodoState;
	/** The visible occurrences, earliest first. */
	occurrences: O[];
	/** The visible places (occurrences and references), earliest first. */
	places: P[];
	/** The visible changes made outside of the protocols, earliest first. */
	changes: C[];
}

/**
 * The view of one todo from all its occurrences and places; undefined when the reader may not see it: no
 * visible occurrence, or its latest occurrence is internal and they may not read that protocol's internal parts.
 */
export function viewOf<
	O extends StoredOccurrence,
	P extends Place,
	C extends StoredChange,
>(
	{
		occurrences,
		appearances,
		changes,
	}: {
		occurrences: readonly O[];
		appearances: readonly P[];
		/** Earliest first. */
		changes: readonly C[];
	},
	rightsOf: (protocolId: string) => Rights,
): TodoView<O, P, C> | undefined {
	const ordered = [...occurrences].sort(comparePlaces);
	const latest = ordered.at(-1);
	if (latest === undefined) return undefined;
	if (latest.access !== "public" && !rightsOf(latest.protocolId).internal) {
		return undefined;
	}
	const seen = ordered.filter((place) =>
		visible(place, rightsOf(place.protocolId)),
	);
	if (seen.length === 0) return undefined;
	const made = visibleChanges(changes, ordered, rightsOf);
	return {
		state: stateOf(seen, made),
		occurrences: seen,
		changes: made,
		places: appearances
			.filter((place) => visible(place, rightsOf(place.protocolId)))
			.sort(comparePlaces),
	};
}
