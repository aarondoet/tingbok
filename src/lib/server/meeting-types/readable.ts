/*
 * The meeting types a plugin lists (`ctx.types.readable`): the types whoever its code acts for may read, as
 * the core policy decides. The system sees every type.
 */
import type { TypeReader, TypeReaders, TypeSummary } from "@tingbok/plugin-sdk";
import type { Database } from "../db/client.ts";
import { raise } from "../errors.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import type { StoredRecurrence } from "@tingbok/plugin-sdk/recurrence";

export interface TypeReaderDeps {
	database: () => Database;
	/** Who the plugin's code acts for now. */
	actor(): Actor;
	policy: () => Promise<Policy>;
}

/**
 * A type row as the SDK's summary. The recurrence is present only when the type has one; the stored value
 * is the same `{ rrule, dtstart, exdates? }` shape.
 */
export function typeSummaryOf<
	T extends {
		id: string;
		name: string;
		shortName: string;
		recurrence: StoredRecurrence | null;
	},
>(row: T): Omit<T, "recurrence"> & { recurrence?: StoredRecurrence } {
	const { recurrence, ...rest } = row;
	return recurrence === null ? rest : { ...rest, recurrence };
}

/**
 * Who reads a type's protocols (`ctx.types.readers`): everyone signed in when the public list is empty, and in any
 * case the groups of every list. The lists are the policy's own rows (`meeting_type_access`).
 */
export async function readersOf(
	database: Database,
	typeId: string,
): Promise<TypeReaders | undefined> {
	const type = await database.query.meetingType.findFirst({
		columns: { id: true },
		where: { id: typeId },
	});
	if (!type) return undefined;
	const rows = await database.query.meetingTypeAccess.findMany({
		columns: { level: true, groupName: true },
		where: { typeId },
	});
	return {
		everyone: !rows.some((row) => row.level === "public"),
		groups: [...new Set(rows.map((row) => row.groupName))].sort(),
	};
}

/** The `ctx.types` reader of the host. */
export function typeReaderOf(deps: TypeReaderDeps): TypeReader {
	return {
		readers: async (typeId) => {
			// The groups of the access lists are nobody's business but the system's.
			if (deps.actor().kind !== "system") raise("forbidden");
			return readersOf(deps.database(), typeId);
		},
		async readable({ level = "internal" } = {}): Promise<TypeSummary[]> {
			const actor = deps.actor();
			const policy = await deps.policy();
			const rows = await deps.database().query.meetingType.findMany({
				columns: { id: true, name: true, shortName: true, recurrence: true },
				orderBy: { name: "asc", id: "asc" },
			});
			const permission =
				level === "public"
					? "core:protocol.read"
					: "core:protocol.read-internal";
			return rows
				.filter(
					({ id }) =>
						actor.kind === "system" ||
						policy.can(
							actor,
							permission,
							// Visitors read published protocols, and hold nothing on a type itself.
							actor.kind === "anonymous"
								? { kind: "protocol", id: "", typeId: id, published: true }
								: { kind: "type", id },
						),
				)
				.map(typeSummaryOf);
		},
	};
}
