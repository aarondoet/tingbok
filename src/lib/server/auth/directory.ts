import type { Users } from "@tingbok/plugin-sdk";
import { db } from "../db/index.ts";

/** The most accounts one search returns. */
export const MAX_USER_SEARCH = 50;
/** The most accounts one page of the list returns. */
export const MAX_USER_LIST = 500;

/** Escapes the characters `LIKE` treats as wildcards, so a query is matched as plain text. */
function escapeLike(text: string): string {
	return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

const columns = {
	id: true,
	username: true,
	name: true,
	email: true,
	locale: true,
} as const;

/** The user directory plugins reach as `ctx.users`: accounts by id, by group and by a text search. */
export function userDirectory(): Users {
	return {
		async get(userId) {
			const found = await db().query.user.findFirst({
				where: { id: userId },
				columns,
			});
			return found ? present(found) : undefined;
		},
		async withGroups(groups) {
			const names = [...new Set(groups)];
			if (names.length === 0) return [];
			const rows = await db().query.user.findMany({
				where: { groups: { name: { in: names } } },
				columns: { id: true },
				orderBy: { id: "asc" },
			});
			return rows.map((row) => row.id);
		},
		async list({ after, limit }) {
			const rows = await db().query.user.findMany({
				...(after === undefined ? {} : { where: { id: { gt: after } } }),
				columns,
				orderBy: { id: "asc" },
				limit: Math.min(Math.max(limit, 1), MAX_USER_LIST),
			});
			return rows.map(present);
		},
		async search(query, options) {
			const text = query.trim();
			if (!text) return [];
			const pattern = `%${escapeLike(text)}%`;
			const rows = await db().query.user.findMany({
				where: {
					OR: [
						{ name: { ilike: pattern } },
						{ username: { ilike: pattern } },
						{ email: { ilike: pattern } },
					],
				},
				columns,
				orderBy: { name: "asc", id: "asc" },
				limit: Math.min(Math.max(options?.limit ?? 10, 1), MAX_USER_SEARCH),
			});
			return rows.map(present);
		},
	};
}

function present(row: {
	id: string;
	username: string | null;
	name: string;
	email: string;
	locale: string;
}) {
	const { username, ...rest } = row;
	return username === null ? rest : { ...rest, username };
}
