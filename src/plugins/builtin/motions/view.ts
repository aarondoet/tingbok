/*
 * What one reader may see of a motion: the occurrences and references they may read, and the state those
 * occurrences add up to. Motions are never internal, but a reference may be: it needs the internal read
 * permission of its protocol. Pure.
 */
import { type MotionState, type MotionValues, stateOf } from "./model.ts";

/** What a reader may read of one protocol. */
export interface Rights {
	read: boolean;
	internal: boolean;
}

/** A place of a motion as stored, with what orders it. */
export interface Place {
	/** Null for the decision of a motion outside of a protocol. */
	protocolId: string | null;
	position: number;
	/** `public` or `internal`; a decision outside of a protocol is internal until its record is published. */
	access: string;
	/** The protocol's wall-clock start, or the time of the decision. */
	startsAt: string;
}

export interface StoredOccurrence extends Place {
	/** The meeting type of its protocol, or of the decision. */
	typeId: string;
	/** For a decision outside of a protocol: the protocol that records it. */
	recordedIn?: string | null;
	values: MotionValues;
}

/** The order of places: by the protocol's start, then the protocol, then the place in it. */
export function comparePlaces(a: Place, b: Place): number {
	const by = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
	return (
		by(a.startsAt, b.startsAt) ||
		by(a.protocolId ?? "", b.protocolId ?? "") ||
		a.position - b.position
	);
}

/** Whether a reader with `rights` sees a place. */
export function visible(place: Place, rights: Rights): boolean {
	return rights.read && (place.access === "public" || rights.internal);
}

/**
 * Whether every reader of an export of this meeting type may read what an occurrence writes: a decision outside of
 * a protocol only once its record is published.
 */
export const inExportsOf = (
	typeId: string,
	occurrence: StoredOccurrence,
): boolean =>
	occurrence.typeId === typeId &&
	(occurrence.protocolId !== null || occurrence.access === "public");

export interface MotionView<O extends StoredOccurrence, P extends Place> {
	state: MotionState;
	/** The visible occurrences, earliest first. */
	occurrences: O[];
	/** The visible places (occurrences and references), earliest first. */
	places: P[];
}

/**
 * The view of one motion from all its occurrences and places; undefined when the reader sees no occurrence.
 */
export function viewOf<O extends StoredOccurrence, P extends Place>(
	occurrences: readonly O[],
	places: readonly P[],
	rightsOf: (place: Place) => Rights,
): MotionView<O, P> | undefined {
	const seen = occurrences
		.filter((place) => visible(place, rightsOf(place)))
		.sort(comparePlaces);
	if (seen.length === 0) return undefined;
	return {
		state: stateOf(seen.map((occurrence) => occurrence.values)),
		occurrences: seen,
		places: places
			.filter((place) => visible(place, rightsOf(place)))
			.sort(comparePlaces),
	};
}
