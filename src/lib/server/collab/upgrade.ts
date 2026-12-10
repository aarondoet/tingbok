import type { UpgradeHandler } from "../../../../server/upgrade.ts";
import { handleCollabUpgrade } from "./index.ts";

/** The WebSocket upgrades of the collaboration server (`/collab/<protocolId>`), registered in `init()`. */
export const handleUpgrade: UpgradeHandler = (req, socket, head) =>
	handleCollabUpgrade(req, socket, head);
