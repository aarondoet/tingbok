/*
 * BigBlueButton: a room has to be created before anybody can join it, and every call carries a checksum made with
 * the secret of the server. Creating a room that is open already changes nothing, so it is done for whoever joins.
 */
import { createHash } from "node:crypto";
import type { OutboundHttp } from "@tingbok/plugin-sdk";
import type { Provider } from "./providers.ts";

/** Somebody waits in front of a blank page while the room is created, so a server that does not answer fails soon. */
const TIMEOUT_MS = 5000;

export function bigBlueButton({
	url,
	secret,
	http,
}: {
	/** The address of the server without the `api` at its end. */
	url: string;
	secret: string;
	http: OutboundHttp;
}): Provider {
	const signed = (call: string, params: Record<string, string>): string => {
		const query = new URLSearchParams(params).toString();
		const checksum = createHash("sha256")
			.update(`${call}${query}${secret}`)
			.digest("hex");
		return `${url}/api/${call}?${query}&checksum=${checksum}`;
	};
	return {
		async open(room) {
			const response = await http.fetch(
				signed("create", {
					meetingID: room.id,
					name: room.name,
					logoutURL: room.leaveUrl,
					record: "false",
					autoStartRecording: "false",
					allowStartStopRecording: "false",
				}),
				{ timeoutMs: TIMEOUT_MS },
			);
			const answer = await response.text();
			if (/<returncode>\s*SUCCESS\s*<\/returncode>/.test(answer)) return;
			const reason = /<messageKey>(\w{1,60})<\/messageKey>/.exec(answer)?.[1];
			throw new Error(
				`BigBlueButton did not open the room: HTTP ${response.status}, ${reason ?? "no reason given"}`,
			);
		},
		joinUrl: async (room, person) =>
			signed("join", {
				meetingID: room.id,
				fullName: person.name,
				userID: person.id,
				role: person.moderator ? "MODERATOR" : "VIEWER",
				redirect: "true",
				errorRedirectUrl: room.failedUrl,
			}),
	};
}
