import type { UpgradeHandler } from "../../../../server/upgrade.ts";

/** Placeholder until the collaboration server exists: declines every upgrade. */
export const handleUpgrade: UpgradeHandler = () => false;
