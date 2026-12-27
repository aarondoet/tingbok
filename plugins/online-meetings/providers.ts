/* The video servers the plugin knows itself. Other plugins add theirs with `registerProvider` (`types.ts`). */
import type { OutboundHttp } from "@tingbok/plugin-sdk";
import { bigBlueButton } from "./bigbluebutton.ts";
import { jitsi } from "./jitsi.ts";
import type { TypeSettings } from "./manifest.ts";
import type { VideoProvider } from "./types.ts";

/** What opens the rooms and leads into them. */
export type Provider = Pick<VideoProvider, "open" | "joinUrl">;

/** The server of a meeting type, or `undefined` when it uses none of these or its settings are not complete. */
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
