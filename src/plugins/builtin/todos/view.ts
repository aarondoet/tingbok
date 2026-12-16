/*
 * What one reader may see of a todo: the occurrences and references they may read, and the state those
 * occurrences add up to. Pure. Internal parts need `core:protocol.read-internal` of their protocol, and a todo
 * whose latest occurrence is internal is internal as a whole.
 */
import { stateOf, type TodoState, type TodoValues } from "./model.ts";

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

export interface StoredOccurrence extends Place {
	values: TodoValues;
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

export interface TodoView<O extends StoredOccurrence, P extends Place> {
	state: TodoState;
	/** The visible occurrences, earliest first. */
	occurrences: O[];
	/** The visible places (occurrences and references), earliest first. */
	places: P[];
}

/**
 * The view of one todo from all its occurrences and places; undefined when the reader may not see it: no
 * visible occurrence, or its latest occurrence is internal and they may not read that protocol's internal parts.
 */
export function viewOf<O extends StoredOccurrence, P extends Place>(
	occurrences: readonly O[],
	places: readonly P[],
	rightsOf: (protocolId: string) => Rights,
): TodoView<O, P> | undefined {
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
	return {
		state: stateOf(seen.map((occurrence) => occurrence.values)),
		occurrences: seen,
		places: places
			.filter((place) => visible(place, rightsOf(place.protocolId)))
			.sort(comparePlaces),
	};
}
