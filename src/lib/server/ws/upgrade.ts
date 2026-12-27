import type { UpgradeHandler } from "../../../../server/upgrade.ts";
import { handleCollabUpgrade } from "../collab/index.ts";
import { handleLiveUpgrade } from "../live/index.ts";

/** The app's WebSockets: collaboration (`/collab/<protocolId>`) and live updates (`/live`), registered in `init()`. */
export const handleUpgrade: UpgradeHandler = (req, socket, head, address) =>
	handleCollabUpgrade(req, socket, head) ||
	handleLiveUpgrade(req, socket, head, address);
