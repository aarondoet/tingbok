import type { usePluginActions } from "@tingbok/plugin-sdk/client";

/** The plugin's actions as its components call them. */
export type RetentionActions = ReturnType<
	typeof usePluginActions<"builtin:retention">
>;

/** What the page shows; every component gets its part. */
export type Overview = Awaited<ReturnType<RetentionActions["overview"]>>;
export type DatasetEntry = Overview["datasets"][number];
