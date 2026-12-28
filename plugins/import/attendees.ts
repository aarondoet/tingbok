/*
 * The people in the attendance list of a protocol's front matter (`attendees`). An entry names a person by handle or
 * by number (`P-12`), and a number only means something on the instance that gave it. Pure.
 */

const PERSON_ID = /^P-\d+$/;

/** A person a text names by number, with the name when the text has it (a guest). */
export interface NumberedPerson {
	id: string;
	name?: string;
}

type Entry = Record<string, unknown>;

const isNumber = (value: unknown): value is string =>
	typeof value === "string" && PERSON_ID.test(value);

const entriesOf = (attendees: unknown): unknown[] =>
	Array.isArray(attendees) ? attendees : [];

const isEntry = (value: unknown): value is Entry =>
	typeof value === "object" && value !== null;

/** The people the list names by number, each once. */
export function numberedPeople(attendees: unknown): NumberedPerson[] {
	const found = new Map<string, NumberedPerson>();
	const add = (id: unknown, name?: unknown) => {
		if (!isNumber(id) || found.get(id)?.name !== undefined) return;
		found.set(id, { id, ...(typeof name === "string" ? { name } : {}) });
	};
	for (const entry of entriesOf(attendees)) {
		if (!isEntry(entry)) {
			add(entry);
			continue;
		}
		add(entry.person);
		add(entry.id, entry.guest);
		entriesOf(entry.proxyFor).forEach((id) => add(id));
	}
	return [...found.values()];
}

/**
 * The list with the numbers of this instance. A person without one is left out, a guest keeps the name and gets a
 * number of their own later. `leftOut` names who is missing now.
 */
export function withPeople(
	attendees: unknown,
	numbers: ReadonlyMap<string, string>,
): { attendees: unknown; leftOut: string[] } {
	const leftOut = new Set<string>();
	/** The value here; nothing for a number that has none. */
	const here = (value: unknown): unknown[] => {
		if (!isNumber(value)) return [value];
		const number = numbers.get(value);
		if (number !== undefined) return [number];
		leftOut.add(value);
		return [];
	};
	const entryHere = ({ id, ...entry }: Entry): Entry[] => {
		if (isNumber(entry.person)) {
			const [person] = here(entry.person);
			if (person === undefined) return [];
			entry.person = person;
		}
		if (Array.isArray(entry.proxyFor)) {
			entry.proxyFor = entry.proxyFor.flatMap(here);
		}
		const number = isNumber(id) ? numbers.get(id) : id;
		return [number === undefined ? entry : { ...entry, id: number }];
	};
	if (!Array.isArray(attendees)) return { attendees, leftOut: [] };
	return {
		attendees: attendees.flatMap((entry: unknown) =>
			isEntry(entry) ? entryHere(entry) : here(entry),
		),
		leftOut: [...leftOut],
	};
}
