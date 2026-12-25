/*
 * What a room and the people in it are called at the video server. The names are derived from a key of this
 * instance: the same on every instance and for every person, but nobody outside can work them out from the ID of
 * a protocol, which public readers may know.
 */
import { createHmac, randomBytes } from "node:crypto";
import type { PluginDb, ProtocolSummary, Secrets } from "@tingbok/plugin-sdk";
import { eq } from "drizzle-orm";
import { roomKey } from "./schema.ts";

const SCOPE = "room-key";

/** The key as text, made the first time it is asked for. Two instances that make one at once keep the same. */
export async function readRoomKey(
	db: PluginDb,
	secrets: Pick<Secrets, "seal" | "open">,
): Promise<string> {
	const fresh = () =>
		secrets.seal(randomBytes(32).toString("base64url"), SCOPE);
	const stored = async () => (await db.select().from(roomKey))[0]?.sealed;
	let sealed = await stored();
	if (sealed === undefined) {
		await db.insert(roomKey).values({ sealed: fresh() }).onConflictDoNothing();
		sealed = (await stored())!;
	}
	try {
		return secrets.open(sealed, SCOPE);
	} catch {
		// The key of the instance was replaced, so this one is lost: the rooms get new names.
		await db
			.update(roomKey)
			.set({ sealed: fresh() })
			.where(eq(roomKey.sealed, sealed));
		return secrets.open((await stored())!, SCOPE);
	}
}

const derive = (key: string, what: string) =>
	createHmac("sha256", key).update(what).digest("hex").slice(0, 32);

/** The ID of a protocol's room: lower case, as Jitsi and BigBlueButton take it. */
export const roomIdOf = (key: string, protocolId: string) =>
	`tingbok-${derive(key, `room:${protocolId}`)}`;

/** The ID a person has at the video server: the same in every room, and not the ID of the account. */
export const personIdOf = (key: string, userId: string) =>
	derive(key, `user:${userId}`);

/** The longest name BigBlueButton takes for a room. */
const NAME_MAX = 64;

/** What the video server shows as the name of the room: the meeting type and the day, never the protocol's title. */
export function roomNameOf(
	typeName: string,
	date: ProtocolSummary["date"],
): string {
	const day = date.toString().slice(0, 10);
	return `${typeName.slice(0, NAME_MAX - day.length - 1)} ${day}`;
}
