/*
 * Jitsi Meet: a room exists as soon as somebody enters it, so the plugin never calls the server. A server that
 * requires tokens (`prosody` with `app_id` and `app_secret`) gets one with each link: it names the room, the
 * person and whether they moderate.
 */
import { Temporal } from "@tingbok/plugin-sdk/time";
import { SignJWT } from "jose";
import type { Provider } from "./providers.ts";

/** A token can be used this long: enough to come back after a lost connection. */
const TOKEN_HOURS = 4;

/** The clocks of the two servers may differ by this much. */
const SKEW_SECONDS = 60;

const seconds = (instant: Temporal.Instant) =>
	Math.floor(instant.epochMilliseconds / 1000);

export function jitsi({
	url,
	tokens,
}: {
	/** `https://` and the host. */
	url: string;
	tokens?: { appId: string; secret: string };
}): Provider {
	return {
		async joinUrl(room, person, { now, closes }) {
			const link = new URL(room.id, `${url}/`);
			if (tokens !== undefined) {
				const expires = now.add({ hours: TOKEN_HOURS });
				const moderator = String(person.moderator);
				const token = await new SignJWT({
					room: room.id,
					// Any tenant: the token already names the one room it is for.
					sub: "*",
					context: {
						user: {
							id: person.id,
							name: person.name,
							moderator,
							affiliation: person.moderator ? "owner" : "member",
						},
					},
				})
					.setProtectedHeader({ alg: "HS256", typ: "JWT" })
					.setIssuer(tokens.appId)
					.setAudience(tokens.appId)
					.setNotBefore(seconds(now) - SKEW_SECONDS)
					.setExpirationTime(
						seconds(
							Temporal.Instant.compare(expires, closes) < 0 ? expires : closes,
						),
					)
					.sign(new TextEncoder().encode(tokens.secret));
				link.searchParams.set("jwt", token);
			}
			// Read by the page of Jitsi in the browser; the name of the room is all it says.
			link.hash = `config.subject=${encodeURIComponent(JSON.stringify(room.name))}`;
			return link.href;
		},
	};
}
