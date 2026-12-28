/* Who is asked in a new poll: people and groups of the directory, and others by their mail address. */
import type { ServerContext } from "@tingbok/plugin-sdk";
import { newToken } from "./tokens.ts";
import type { participant } from "./schema.ts";
import { PEOPLE_MAX } from "./types.ts";

type NewParticipant = Omit<typeof participant.$inferInsert, "pollId">;

export interface Asked {
	/** `person:<id>` and `group:<id>`. */
	people: readonly string[];
	addresses: readonly { address: string; name?: string | undefined }[];
}

/**
 * Everybody who is asked, each once. Whoever has an account signs in; everybody else gets a personal link. The directory
 * is asked for the caller, so nobody can ask people they cannot see.
 */
export async function askedOf(
	ctx: Pick<ServerContext, "asSystem" | "plugins" | "secrets">,
	{ people, addresses }: Asked,
): Promise<
	{ participants: NewParticipant[] } | { problem: "person" | "too-many-people" }
> {
	const directory = ctx.plugins.get("builtin:people")!;
	const ids = new Set<string>();
	for (const entry of people) {
		const [kind, id = ""] = entry.split(":");
		if (kind === "group") {
			const members = await directory.membersOf(id);
			for (const { personId } of members) ids.add(personId);
		} else if (
			(await directory.getPerson({ personId: id }))?.personId === undefined
		) {
			return { problem: "person" };
		} else {
			ids.add(id);
		}
	}
	const others = new Map(
		addresses.map((entry) => [entry.address.toLowerCase(), entry]),
	);
	if (ids.size + others.size > PEOPLE_MAX)
		return { problem: "too-many-people" };
	const participants: NewParticipant[] = [];
	for (const personId of ids) {
		const id = crypto.randomUUID();
		const account = await ctx.asSystem(() => directory.userIdOf(personId));
		participants.push({
			id,
			personId,
			...(account === undefined ? newToken(ctx.secrets, id).stored : {}),
		});
	}
	for (const { address, name = "" } of others.values()) {
		const id = crypto.randomUUID();
		participants.push({
			id,
			address,
			name: name === "" ? null : name,
			...newToken(ctx.secrets, id).stored,
		});
	}
	return { participants };
}
