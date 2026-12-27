/*
 * Finds the person a CSV row means: by its handle, then by its email, and by its exact name only when it
 * has neither. A merged person stands for the one they were merged into. The people an import is about to
 * create join the directory, so that two rows for one new person are noticed.
 */
import type { PluginDb } from "@tingbok/plugin-sdk";
import { peopleGroup, person, type PersonKind } from "./schema.ts";

/** A person as the import sees them, or one it will create (without an id). */
export type Target = {
	id?: string;
	handle: string | null;
	displayName: string;
	kind: PersonKind;
	email: string | null;
	locale: string | null;
	note: string | null;
	reminders: boolean;
	archived: boolean;
	forgotten: boolean;
	/** The row of the file that this person belongs to. */
	row?: number;
};

export type Group = typeof peopleGroup.$inferSelect;

/**
 * A record that a row can mean. `target` is the person; `source` is the record that has the handle, email
 * or name, which differs from the target only when it was merged into it.
 */
export type Candidate = { target: Target; source: Target };

export type MatchError =
	"group-handle" | "handle-differs" | "ambiguous-email" | "ambiguous-name";

/** What a row means: a person, nobody yet, or a refusal. */
export type Match =
	| { type: "found"; candidate: Candidate }
	| { type: "none" }
	| { type: "error"; error: MatchError; detail?: string };

/** How emails are compared. */
const emailKey = (email: string) => email.trim().toLowerCase();

const idle = ({ target }: Candidate) => target.archived || target.forgotten;

/** The best candidates: people in use by their own data, then through a merge, then those not in use. */
function preferred(candidates: readonly Candidate[]): Candidate[] {
	const active = candidates.filter((candidate) => !idle(candidate));
	const own = active.filter(({ target, source }) => target === source);
	const best = own.length > 0 ? own : active.length > 0 ? active : candidates;
	// One person can be found through several records merged into them.
	return best.filter(
		(candidate, index) =>
			best.findIndex(({ target }) => target === candidate.target) === index,
	);
}

export class Directory {
	readonly #groupHandles: ReadonlyMap<string, Group>;
	readonly #handles = new Map<string, Candidate>();
	readonly #emails = new Map<string, Candidate[]>();
	readonly #names = new Map<string, Candidate[]>();
	readonly #accounts = new Map<string, Target>();
	readonly #ids = new Map<string, Target>();

	constructor(
		people: readonly (typeof person.$inferSelect)[],
		groups: readonly Group[],
	) {
		this.#groupHandles = new Map(groups.map((group) => [group.handle, group]));
		const sources = new Map<string, Target>(
			people.map((row) => [
				row.id,
				{
					id: row.id,
					handle: row.handle,
					displayName: row.displayName,
					kind: row.kind,
					email: row.email,
					locale: row.locale,
					note: row.note,
					reminders: row.reminders,
					archived: row.archivedAt !== null,
					forgotten: row.forgottenAt !== null,
				},
			]),
		);
		for (const row of people) {
			const source = sources.get(row.id)!;
			// A merge always points to the root, so one step is enough.
			const target = sources.get(row.mergedInto ?? row.id)!;
			this.#ids.set(row.id, target);
			this.#register({ target, source }, row.userId);
		}
	}

	static async load(db: PluginDb): Promise<Directory> {
		return new Directory(
			await db.select().from(person),
			await db.select().from(peopleGroup),
		);
	}

	#register(candidate: Candidate, userId?: string | null): void {
		const { handle, email, displayName, forgotten } = candidate.source;
		if (handle) this.#handles.set(handle, candidate);
		if (userId) this.#accounts.set(userId, candidate.target);
		// The name of a forgotten person is only their id.
		this.addKeys(candidate, {
			...(email ? { email } : {}),
			...(forgotten ? {} : { name: displayName }),
		});
	}

	/** Adds a person the import will create. */
	add(target: Target, userId?: string): void {
		this.#register({ target, source: target }, userId);
	}

	/** Makes a person findable by an email or a name that a row gives them. */
	addKeys(candidate: Candidate, keys: { email?: string; name?: string }): void {
		const add = (map: Map<string, Candidate[]>, key: string) =>
			map.set(key, [...(map.get(key) ?? []), candidate]);
		if (keys.email) add(this.#emails, emailKey(keys.email));
		if (keys.name) add(this.#names, keys.name.trim());
	}

	/** The person of this id, or the one they were merged into. */
	byId(id: string): Target {
		return this.#ids.get(id)!;
	}

	/** The ids of everybody a row can change. */
	ids(): string[] {
		return [...new Set(this.#ids.values())].flatMap((target) =>
			target.forgotten ? [] : [target.id!],
		);
	}

	/** The people group with this handle. */
	groupOf(handle: string): Group | undefined {
		return this.#groupHandles.get(handle);
	}

	/** Whose handle this is. */
	byHandle(handle: string): Target | undefined {
		return this.#handles.get(handle)?.target;
	}

	/** Who belongs to this account. */
	byAccount(userId: string): Target | undefined {
		return this.#accounts.get(userId);
	}

	/** Another person in use who has this email. */
	emailHolder(email: string, except: Target): Target | undefined {
		return this.#emails
			.get(emailKey(email))
			?.find(
				(candidate) =>
					candidate.target === candidate.source &&
					candidate.target !== except &&
					!idle(candidate),
			)?.target;
	}

	match(cells: {
		handle?: string | undefined;
		email?: string | undefined;
		name?: string | undefined;
		kind?: PersonKind | undefined;
	}): Match {
		const { handle, email, name, kind } = cells;
		if (handle) {
			if (this.#groupHandles.has(handle)) {
				return { type: "error", error: "group-handle" };
			}
			const candidate = this.#handles.get(handle);
			if (candidate) return { type: "found", candidate };
		}
		if (email) {
			// Handles never change, so someone archived may come back as a new person with another one.
			let found = preferred(
				(this.#emails.get(emailKey(email)) ?? []).filter(
					(candidate) => !handle || !idle(candidate),
				),
			);
			if (found.length > 1) {
				// People who share an address are told apart by their names.
				found = found.filter(
					({ source }) => source.displayName.trim() === name,
				);
				if (found.length !== 1) {
					return { type: "error", error: "ambiguous-email" };
				}
			}
			const [candidate] = found;
			if (!candidate) return { type: "none" };
			return handle
				? {
						type: "error",
						error: "handle-differs",
						detail: candidate.target.displayName,
					}
				: { type: "found", candidate };
		}
		if (handle || !name) return { type: "none" };
		const found = preferred(
			(this.#names.get(name) ?? []).filter(
				({ source }) => kind === undefined || source.kind === kind,
			),
		);
		if (found.length > 1) return { type: "error", error: "ambiguous-name" };
		return found[0] ? { type: "found", candidate: found[0] } : { type: "none" };
	}
}
