/*
 * What the plugin needs from a video server. A provider is added by writing its module and naming it here and in
 * the settings (`manifest.ts`).
 */
import type { OutboundHttp } from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import { bigBlueButton } from "./bigbluebutton.ts";
import { jitsi } from "./jitsi.ts";
import type { TypeSettings } from "./manifest.ts";

/** A room at the video server. */
export interface Room {
	id: string;
	/** What the server shows as the name of the room. */
	name: string;
	/** Where the server sends people who leave the room. */
	leaveUrl: string;
	/** Where the server sends people it cannot let in. */
	failedUrl: string;
}

/** A person who joins: all the video server is told about them. */
export interface Person {
	id: string;
	name: string;
	moderator: boolean;
}

export interface Provider {
	/**
	 * Opens the room at the server, or finds it open; throws when that fails, with a message without secrets. A
	 * provider whose rooms open by themselves has none.
	 */
	open?(room: Room): Promise<void>;
	/** The personal link into the room. */
	joinUrl(
		room: Room,
		person: Person,
		/** `closes`: when the meeting can no longer be joined. */
		times: { now: Temporal.Instant; closes: Temporal.Instant },
	): Promise<string>;
}

/** The provider of a meeting type, or `undefined` when it has none or its settings are not complete. */
export function providerOf(
	settings: TypeSettings,
	http: OutboundHttp,
): Provider | undefined {
	const { provider, jitsiUrl, jitsiAppId, jitsiSecret, bbbUrl, bbbSecret } =
		settings;
	if (provider === "jitsi" && jitsiUrl !== "") {
		if (jitsiAppId === "") return jitsi({ url: jitsiUrl });
		// An app ID without its secret is no setup without tokens: the server would refuse everybody.
		return jitsiSecret
			? jitsi({
					url: jitsiUrl,
					tokens: { appId: jitsiAppId, secret: jitsiSecret },
				})
			: undefined;
	}
	if (provider === "bigbluebutton" && bbbUrl !== "" && bbbSecret) {
		return bigBlueButton({ url: bbbUrl, secret: bbbSecret, http });
	}
	return undefined;
}
